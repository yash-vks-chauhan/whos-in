// Paste a personal link through standard input, never through command-line arguments.
// Both forms work: the one from the API and the /invite link from the web app.
// The token stays in the fragment until the client moves it to Authorization.
import { readFileSync } from 'node:fs';

async function run() {
  const base = new URL(process.env.API_ORIGIN ?? 'http://127.0.0.1:4317');
  const link = new URL(readFileSync(0, 'utf8').trim(), base);
  if (
    link.origin !== base.origin ||
    !['/api/participant', '/invite'].includes(link.pathname) ||
    link.search ||
    link.username ||
    link.password ||
    (link.protocol !== 'https:' && link.hostname !== '127.0.0.1') ||
    !/^#[\w-]{43}$/.test(link.hash)
  )
    throw Error();
  const headers = { authorization: 'Bearer ' + link.hash.slice(1) };
  const response = await fetch(new URL('/api/participant', base), { headers, redirect: 'error' });
  if (!response.ok) throw Error();
  console.log(JSON.stringify(await response.json(), null, 2));
}
run().catch(() => {
  console.error('Personal link unavailable. Check the configured origin or request a fresh link.');
  process.exitCode = 1;
});
