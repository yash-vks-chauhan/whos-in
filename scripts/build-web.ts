import { build, type Plugin } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

/**
 * The windows for editing stand inside an element with the class "old" and have a stylesheet of their own.
 * Both stylesheets use names such as .btn and .row, so each one stops at that border. Only the marbles are the same.
 */
const inside = ':where(.old,.old *)', outside = ':where(:not(.old *),.gm)';
function fence(css: string, guard: string): string {
  let out = '', at = 0;
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const split = (list: string) => {
    const parts = [''];
    let depth = 0;
    for (const c of list) {
      depth += c === '(' || c === '[' ? 1 : c === ')' || c === ']' ? -1 : 0;
      if (c === ',' && !depth) parts.push('');
      else parts[parts.length - 1] += c;
    }
    return parts;
  };
  const one = (selector: string) => {
    selector = selector.trim();
    if (/view-transition|^(?:body|#root)\b/.test(selector)) return selector;
    let depth = 0, last = 0;
    for (let i = 0; i < selector.length; i++) {
      const c = selector[i]!;
      depth += c === '(' || c === '[' ? 1 : c === ')' || c === ']' ? -1 : 0;
      if (!depth && /[\s>+~]/.test(c)) last = i + 1;
    }
    const end = selector.slice(last).search(/::|:(?:before|after)\b/);
    const cut = end < 0 ? selector.length : last + end;
    return selector.slice(0, cut) + guard + selector.slice(cut);
  };
  while (at < css.length) {
    const open = css.slice(at).search(/[{;]/);
    if (open < 0) return out + css.slice(at);
    const head = css.slice(at, at + open);
    at += open + 1;
    if (css[at - 1] === ';') { out += head + ';'; continue; }
    const from = at;
    for (let depth = 1; depth; at++) {
      if (at >= css.length) throw Error('A style rule is not closed.');
      depth += css[at] === '{' ? 1 : css[at] === '}' ? -1 : 0;
    }
    const body = css.slice(from, at - 1), rule = head.trim();
    out += (rule.startsWith('@') ? head : split(rule).map(one).join(',')) + '{' +
      (/^@(?:media|supports)/.test(rule) ? fence(body, guard) : body) + '}';
  }
  return out;
}
const styles: Plugin = {
  name: 'styles',
  setup(b) {
    b.onLoad({ filter: /\/web\/(?:look\/look|base|dialogs)\.css$/ }, async ({ path }) => ({
      contents: fence(await readFile(path, 'utf8'), path.endsWith('look.css') ? outside : inside),
      loader: 'css',
    }));
  },
};

// Explicit entry points. Never crawl the checkout or substitute environment variables.
const outdir = 'dist/web';
await mkdir(outdir, { recursive: true });
const result = await build({
  entryPoints: ['web/main.tsx', 'web/first.ts'],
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
  loader: { '.woff2': 'file', '.svg': 'file', '.webp': 'file' },
  plugins: [styles],
  metafile: true,
  write: false,
});
const inputFiles = Object.keys(result.metafile.inputs);
if (inputFiles.some((f) => /(^|\/)(?:local|server|scripts|\.env|\.runs)(\/|$)/.test(f)))
  throw new Error('Unexpected private module in the site.');
const emitted: string[] = [];
for (const file of result.outputFiles) {
  await writeFile(file.path, file.contents);
  emitted.push(basename(file.path));
}
for (const [name, type] of [['icon-light', '.webp'], ['icon-dark', '.webp'], ['share', '.jpg']] as const) {
  const image = await readFile('web/look/' + name + type);
  emitted.push(name + '-' + createHash('sha256').update(image).digest('hex').slice(0, 8).toUpperCase() + type);
  await writeFile(outdir + '/' + emitted.at(-1), image);
}
let html = await readFile('web/index.html', 'utf8');
for (const [mark, name] of Object.entries({
  MAIN_JS: /^main-[\w-]+\.js$/, MAIN_CSS: /^main-[\w-]+\.css$/, FIRST_JS: /^first-[\w-]+\.js$/,
  FONT: /^figtree-latin-wght-normal-\w+\.woff2$/, ICON_LIGHT: /^icon-light-\w+\.webp$/, ICON_DARK: /^icon-dark-\w+\.webp$/,
  SHARE: /^share-\w+\.jpg$/,
})) {
  const file = emitted.find((f) => name.test(f));
  if (!file) throw Error('Missing browser file ' + mark + '.');
  html = html.replace(mark, file);
}
// A preview of a link needs the full address of its picture.
html = html.replaceAll('SITE/', 'https://whos-in-seven.vercel.app/');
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
  if (!emitted.includes(name) && /^[\w-]+-[\w]{8}\.(?:css|js|woff2|svg|webp|jpg)$/.test(name))
    await rm(outdir + '/' + name, { force: true });
}
console.log('Built ' + emitted.length + ' browser assets. No server modules included.');
