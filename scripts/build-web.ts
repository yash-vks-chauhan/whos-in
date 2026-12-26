import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { basename } from 'node:path';

// Explicit entry points. Never crawl the checkout or substitute environment variables.
const outdir = 'dist/web';
await mkdir(outdir, { recursive: true });
const result = await build({
  entryPoints: ['web/main.tsx'],
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['safari16.4', 'chrome113', 'firefox115'],
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
  assetNames: '[name]-[hash]',
  chunkNames: 'part-[hash]',
  entryNames: '[name]-[hash]',
  minify: true,
  loader: { '.woff2': 'file', '.svg': 'file' },
  metafile: true,
  write: false,
});
const inputFiles = Object.keys(result.metafile.inputs);
if (inputFiles.some((f) => /(^|\/)(?:local|server|scripts|\.env|\.runs)(\/|$)/.test(f)))
  throw new Error('Unexpected private module in the site.');
const main = result.outputFiles.find((f) => /main-[\w-]+\.js$/.test(f.path));
const css = result.outputFiles.find((f) => /main-[\w-]+\.css$/.test(f.path));
if (!main || !css) throw Error('Missing browser entry.');
const emitted: string[] = [];
for (const file of result.outputFiles) {
  await writeFile(file.path, file.contents);
  emitted.push(basename(file.path));
}
const html = (await readFile('web/index.html', 'utf8'))
  .replace('MAIN_JS', basename(main.path))
  .replace('MAIN_CSS', basename(css.path));
await copyFile('web/assets/brand.svg', outdir + '/brand.svg');
await mkdir(outdir + '/evidence', { recursive: true });
for (const name of ['pottery-before','pottery-fixed','clinic-before','clinic-fixed']) {
  await copyFile('docs/evidence/' + name + '.jpg',outdir + '/evidence/' + name + '.jpg');
}
await writeFile(outdir + '/index.next', html);
await rename(outdir + '/index.next', outdir + '/index.html');
const manifest = outdir + '/assets.json';
const old: string[] = JSON.parse(await readFile(manifest, 'utf8').catch(() => '[]'));
await writeFile(manifest, JSON.stringify(emitted));
for (const name of old) {
  if (!emitted.includes(name) && /^[\w-]+-[\w]{8}\.(?:css|js|woff2|svg)$/.test(name))
    await rm(outdir + '/' + name, { force: true });
}
console.log('Built ' + emitted.length + ' browser assets. No server modules included.');
