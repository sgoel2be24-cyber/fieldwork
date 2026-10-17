import { createServer } from 'node:http';
import { handleApi } from './api';
const server = createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > 5_000_000) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(part);
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers))
      if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    const request = new Request(`http://127.0.0.1${req.url}`, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : Buffer.concat(chunks),
    });
    const response = await handleApi(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"Request failed."}');
  }
});
const port = Number(process.env.PORT || 4317);
server.listen(port, '127.0.0.1', () =>
  console.log(`Fieldwork API: http://127.0.0.1:${port} (Fireworks keys stay on this server)`),
);
