import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';

export const demoUrl = 'http://127.0.0.1:41731/csvbroin-demo.html';

export async function serveDemo() {
  const html = await readFile(new URL('./csvbroin-demo.html', import.meta.url));
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:41731' || req.url !== '/csvbroin-demo.html') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  });
  server.listen(41731, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

if (import.meta.main) {
  await serveDemo();
  console.log('デモ画面: ' + demoUrl + ' （終了: Ctrl+C）');
}
