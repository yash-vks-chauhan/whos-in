// Produce a fresh release directory from committed files. This step never
// reads .env, calls a service, links a project or deploys anything.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { privateDir } from '../src/client/wa-sync/account.js';

process.umask(0o077);
const git = (...args: string[]) => execFileSync('git', args, { maxBuffer: 8 * 1024 * 1024 });
const rev = git('rev-parse', 'HEAD').toString().trim();
const evidence = [
  'agent-recording.json',
  'accuracy.csv',
  'clinic-before.jpg',
  'clinic-fixed.jpg',
  'demo-transcript.txt',
  'pottery-before.jpg',
  'pottery-fixed.jpg',
  'whos-in.mp4',
];
const fixed = [
  'api/index.ts',
  'vercel.json',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  '.vercelignore',
  '.puppeteerrc.cjs',
  'src/history/observation.ts',
];
const files = new Map<string, string>();
for (const path of git('ls-tree', '-r', '--name-only', '-z', rev).toString().split('\0')) {
  if (
    fixed.includes(path) ||
    /^src\/(?:server\/|domain\/)?[a-z][a-z0-9-]*\.ts$/.test(path) ||
    /^supabase\/migrations\/[0-9]+_[a-z_]+\.sql$/.test(path)
  )
    files.set(path, path);
}
if (fixed.some((f) => !files.has(f)) || !files.has('src/server/showcase.ts'))
  throw Error('Missing source file.');
for (const name of evidence) files.set('docs/evidence/' + name, 'public/evidence/' + name);
const workspace = mkdtempSync(join(privateDir('local'), 'demo-'));
const root = join(workspace, 'app');
const hashes: Record<string, string> = {};
for (const [source, dest] of files) {
  const bytes = git('show', rev + ':' + source);
  const path = join(root, dest);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
  hashes[dest] = createHash('sha256').update(bytes).digest('hex');
}
writeFileSync(join(workspace, 'manifest.json'), JSON.stringify({ rev, files: hashes }, null, 2) + '\n', {
  flag: 'wx',
  mode: 0o600,
});
console.log(JSON.stringify({ root, rev, files: files.size, publicEvidence: evidence.length }));
