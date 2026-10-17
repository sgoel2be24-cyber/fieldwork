import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
try {
  const template = await readFile(new URL('../.env.example', import.meta.url), 'utf8');
  await writeFile(
    new URL('../.env.local', import.meta.url),
    template.replace('APP_TOKEN=', `APP_TOKEN=${randomBytes(32).toString('hex')}`),
    { flag: 'wx', mode: 0o600 },
  );
  console.log(
    'Created .env.local with a private backend pairing token. Add your Fireworks API key and model ID there. No secret values were printed.',
  );
} catch (error) {
  if (error.code === 'EEXIST')
    console.log('.env.local already exists. Your configuration was preserved.');
  else throw error;
}
