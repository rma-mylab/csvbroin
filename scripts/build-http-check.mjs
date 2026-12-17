import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function buildHttpCheck(parent) {
  const root = join(parent, 'csvbroin-http-check');
  const extension = join(root, 'extension');
  await mkdir(root);
  await mkdir(extension);
  const source = new URL('../prototype/http-check/', import.meta.url);
  for (const file of ['manifest.json', 'panel.html', 'panel.css', 'panel.mjs', 'worker.js', 'surface.js']) {
    await copyFile(new URL(file, source), join(extension, file));
  }
  await copyFile(new URL('../src/table.mjs', import.meta.url), join(extension, 'table.mjs'));
  await copyFile(new URL('README.txt', source), join(root, 'README.txt'));
  await copyFile(new URL('../LICENSE', import.meta.url), join(root, 'LICENSE'));
  return { root, extension };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await buildHttpCheck(resolve(process.argv[2] || '.'));
}
