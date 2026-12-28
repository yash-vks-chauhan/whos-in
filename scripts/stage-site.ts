// Collects the files of the public website in a fresh folder: the built pages, the API and the reviewed evidence.
// Run it on a clean commit after npm run build:web. It reads no settings, uploads nothing and starts nothing.
//   npm run stage:site -- /path/to/new/folder             the public sample
//   npm run stage:site -- /path/to/new/folder --accounts  sample trips and real sign-in, see docs/backend.md
// Add --cloud when the server also reads chats with a cloud model.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--'));
const accounts = args.includes('--accounts'),
  cloud = args.includes('--cloud');
if (!out || existsSync(out)) throw Error('Name a new folder.');
if (args.some((a) => a.startsWith('--') && !['--accounts', '--cloud'].includes(a)) || (cloud && !accounts))
  throw Error('Unknown option. --cloud needs --accounts.');
const git = (...a: string[]) => execFileSync('git', a).toString();
if (git('status', '--porcelain').trim()) throw Error('Commit your changes first.');

const fixed = ['api/index.ts', 'package.json', 'package-lock.json', 'tsconfig.json', '.puppeteerrc.cjs', 'src/history/observation.ts'];
const files = git('ls-files', '-z')
  .split('\0')
  .filter(
    (f) =>
      fixed.includes(f) ||
      /^src\/(?:server\/|domain\/)?[a-z][a-z0-9-]*\.ts$/.test(f) ||
      /^supabase\/migrations\/[0-9]+_[a-z_]+\.sql$/.test(f),
  )
  .map((f) => [f, f]);
for (const name of [
  'agent-recording.json', 'accuracy.csv', 'demo-transcript.txt', 'whos-in.mp4',
  'clinic-before.jpg', 'clinic-fixed.jpg', 'pottery-before.jpg', 'pottery-fixed.jpg',
])
  files.push(['docs/evidence/' + name, 'public/evidence/' + name]);
const built: string[] = JSON.parse(readFileSync('dist/web/assets.json', 'utf8'));
for (const name of ['index.html', 'brand.svg', ...built]) {
  if (!/^(?:index\.html|brand\.svg|[\w-]+-[A-Z0-9]{8}\.(?:js|css|woff2|svg|webp|jpg))$/.test(name))
    throw Error('Unexpected file ' + name);
  files.push(['dist/web/' + name, 'public/' + name]);
}
// Vercel shows this file for an address that does not exist. The page recognizes that itself.
files.push(['dist/web/index.html', 'public/404.html']);
for (const [from, to] of files as [string, string][]) {
  mkdirSync(dirname(join(out, to)), { recursive: true });
  copyFileSync(from, join(out, to));
}
writeFileSync(
  join(out, 'public/client-config.json'),
  JSON.stringify(accounts ? { mode: 'connected', email: true, ...(cloud ? { analysis: 'cloud' } : {}) } : { mode: 'public' }),
);

const personal = ['signin', 'sample', 'plan', 'costs', 'decisions', 'ask', 'change', 'import', 'trace', 'invite'];
const policy =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'self'; script-src 'self'; " +
  "font-src 'self'; img-src 'self' blob:; connect-src 'self'; worker-src 'self'";
const headers = (values: Record<string, string>) => Object.entries(values).map(([key, value]) => ({ key, value }));
writeFileSync(
  join(out, 'vercel.json'),
  JSON.stringify(
    {
      regions: ['sin1'],
      buildCommand: '',
      outputDirectory: 'public',
      rewrites: [
        ...[...personal, 'tests', 'privacy'].map((p) => ({ source: '/' + p, destination: '/index.html' })),
        { source: '/api/:route(.*)', destination: '/api/index?route=:route' },
      ],
      headers: [
        {
          source: '/((?!api/|evidence/).*)',
          headers: headers({
            'Content-Security-Policy': policy,
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
            'Cross-Origin-Resource-Policy': 'same-origin',
            'Cross-Origin-Opener-Policy': 'same-origin',
          }),
        },
        // Search engines may list the start, the tests and the privacy page. The rest belongs to one person.
        { source: '/(' + personal.join('|') + ')', headers: headers({ 'X-Robots-Tag': 'noindex, nofollow' }) },
        {
          source: '/(.*)-([A-Z0-9]{8}).(js|css|woff2|svg|webp|jpg)',
          headers: headers({ 'Cache-Control': 'public, max-age=31536000, immutable' }),
        },
      ],
      functions: { 'api/index.ts': { maxDuration: 120 } },
    },
    null,
    2,
  ) + '\n',
);
console.log(files.length + 2 + ' files of ' + git('rev-parse', '--short', 'HEAD').trim() + ' in ' + out);
