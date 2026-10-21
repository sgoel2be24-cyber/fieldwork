"""Package committed source and a fresh extension build; never copy the workspace wholesale."""

import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent.parent


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


if git("status", "--porcelain").strip():
    raise SystemExit("Commit release changes first; the tracked working tree must be clean.")

version = json.loads((ROOT / "package.json").read_text())["version"]
if not re.fullmatch(r"\d+\.\d+\.\d+", version):
    raise SystemExit("Expected a numeric Chrome-compatible release version.")

extension = ROOT / "dist/extension"
manifest = json.loads((extension / "manifest.json").read_text())
if manifest["version"] != version or manifest["manifest_version"] != 3:
    raise SystemExit("Rebuild the extension; manifest/package versions must match.")

with tarfile.open(fileobj=io.BytesIO(git("archive", "HEAD"))) as archive:
    source = {}
    for member in archive.getmembers():
        if member.isdir():
            continue
        if not member.isfile():
            raise SystemExit("Source archive must contain regular files only.")
        source[member.name] = archive.extractfile(member).read()

build_files = {}
for path in sorted(extension.rglob("*")):
    if path.is_symlink():
        raise SystemExit("Extension archive must not contain symlinks.")
    if path.is_file():
        build_files[path.relative_to(extension).as_posix()] = path.read_bytes()
for required in ("manifest.json", "index.html", "background.js"):
    if required not in build_files:
        raise SystemExit(f"Extension is missing {required}; run pnpm build first.")

for name in (*source, *build_files):
    parts = PurePosixPath(name).parts
    if any(part in {".git", ".local", "node_modules", ".eve", "release"} for part in parts):
        raise SystemExit(f"Excluded local path in archive: {name}")
    if any(part.startswith(".env") and part != ".env.example" for part in parts):
        raise SystemExit("Private environment file found; refusing to package.")

# Compare actual local credentials without logging them or copying configuration.
secrets = []
local_env = ROOT / ".env.local"
if local_env.exists():
    for line in local_env.read_text().splitlines():
        match = re.match(r"\s*([A-Z_]*(?:KEY|TOKEN))\s*=\s*(.*?)\s*$", line)
        if match:
            value = match[2].strip("\"'")
            if len(value) >= 12:
                secrets.append(value.encode())
for name, content in {**source, **{f"extension/{k}": v for k, v in build_files.items()}}.items():
    if any(secret in content for secret in secrets):
        raise SystemExit(f"A local credential value was found in {name}; refusing to package.")

out = ROOT / "release" / f"v{version}"
out.mkdir(parents=True, exist_ok=True)


def write_zip(path, files):
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        for name, content in sorted(files.items()):
            archive.writestr(name, content)
    with ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise SystemExit("Archive verification failed.")


extension_zip = out / f"Fieldwork-{version}-extension.zip"
setup_zip = out / f"Fieldwork-{version}-setup.zip"
write_zip(extension_zip, build_files)
prefix = f"Fieldwork-{version}"
setup = {f"{prefix}/backend/{name}": data for name, data in source.items()}
setup.update({f"{prefix}/extension/{name}": data for name, data in build_files.items()})
setup[f"{prefix}/INSTALL.md"] = source["INSTALL.md"]
setup[f"{prefix}/BUILD.txt"] = f"Fieldwork {version}\nCommit: {git('rev-parse', 'HEAD').decode().strip()}\n".encode()
write_zip(setup_zip, setup)
guide = out / "INSTALL.md"
guide.write_bytes(source["INSTALL.md"])
assets = [extension_zip, setup_zip, guide]
(out / "SHA256SUMS.txt").write_text("".join(
    f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n" for path in assets
))
print(f"Packaged v{version} from committed source. No local credentials included.")
for path in [*assets, out / "SHA256SUMS.txt"]:
    print(f"{path.relative_to(ROOT)} ({path.stat().st_size:,} bytes)")
