import { build as viteBuild } from 'vite';
import { build } from 'esbuild';
import { mkdir, writeFile, cp } from 'node:fs/promises';
await viteBuild();
await build({
  entryPoints: ['src/background.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome120',
  outfile: 'dist/extension/background.js',
  minify: true,
});
const manifest = {
  manifest_version: 3,
  name: 'Fieldwork — Personal Job Agent',
  version: '0.1.0',
  description:
    'A private job-search workspace with Fireworks AI tailoring, supported form automation and optional cloud sync.',
  permissions: ['storage', 'activeTab', 'scripting', 'sidePanel', 'alarms'],
  optional_host_permissions: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
  host_permissions: ['http://localhost/*', 'http://127.0.0.1/*'],
  action: { default_title: 'Open Fieldwork' },
  side_panel: { default_path: 'index.html' },
  background: { service_worker: 'background.js', type: 'module' },
  options_page: 'index.html',
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'; base-uri 'self';",
  },
};
await writeFile('dist/extension/manifest.json', JSON.stringify(manifest, null, 2));
await mkdir('dist/extension/demo', { recursive: true });
await cp('public/demo', 'dist/extension/demo', { recursive: true });
console.log('Chrome extension ready: dist/extension');
