import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { supabaseLogin } from './supabase.js';
import { getProvider } from '../runtime.js';
import { createApi } from './api.js';
import { httpServer } from './http.js';
import { database } from './db.js';
import { smtp, token } from './auth.js';
import { claudeVision } from './analysis.js';
import { demoOnly } from './public-demo.js';
import { webSite, type WebMode } from './site.js';
import { requireThat } from '../domain/plan.js';

const folder = 'local/postgres';
type Failure = { code?: string; port?: number; names?: string };
/** Reads settings. An error names them, never their values. */
function setting<T>(names: string, read: () => T) {
  try {
    return read();
  } catch {
    throw Object.assign(Error('Wrong setting'), { code: 'setting', names } satisfies Failure);
  }
}
async function main() {
  if (existsSync('.env')) process.loadEnvFile();
  process.umask(0o077);
  const demo = demoOnly(process.env.API_DEMO_ONLY?.trim() || 'no');
  requireThat(demo !== undefined, 'configure_demo_only');
  const remote = process.env.DATABASE_URL;
  let secret = process.env.ACCESS_SECRET ?? '';
  if (!remote) {
    mkdirSync('local', { recursive: true, mode: 0o700 });
    if (!secret) {
      const file = 'local/api-secret';
      if (!existsSync(file)) writeFileSync(file, token(), { mode: 0o600, flag: 'wx' });
      secret = readFileSync(file, 'utf8').trim();
    }
  }
  setting('ACCESS_SECRET (at least 32 characters)', () => requireThat(secret.length >= 32));
  // Read every setting before the data folder is opened, so that a wrong one ends the program.
  const port = Number(process.env.PORT ?? 4317);
  setting('PORT', () => requireThat(Number.isInteger(port) && port >= 0 && port < 65536));
  const kind = process.env.API_PROVIDER ?? 'ollama';
  const provider =
    demo || kind === 'off'
      ? undefined
      : setting('API_PROVIDER, API_MODEL and the key of this provider', () =>
          getProvider(kind, process.env.API_MODEL || undefined),
        );
  const sender = demo ? undefined : setting('the SMTP settings and API_TEST_INBOX', () => smtp()),
    login = demo ? undefined : setting('SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY', () => supabaseLogin());
  const web = process.argv.includes('--web');
  if (web && !existsSync('dist/web/index.html')) throw Object.assign(Error('No build'), { code: 'not_built' });
  const db = await database({
    url: remote,
    dir: folder,
    migrate: process.env.MIGRATE_DATABASE === 'yes',
  });
  let server: ReturnType<typeof httpServer>;
  try {
    const api = createApi(
      db,
      demo
        ? { secret, publicDemo: true }
        : {
            secret,
            sender,
            login,
            provider,
            dsn: process.env.API_SENTRY === 'yes' ? process.env.SENTRY_DSN : undefined,
            vision: process.env.API_CLOUD_VISION === 'yes' ? claudeVision : undefined,
          },
    );
    const site: WebMode = demo
      ? { mode: 'public' }
      : {
          mode: 'connected',
          analysis: provider && (kind === 'ollama' ? 'device' : 'cloud'),
          email: Boolean(sender || login),
        };
    server = httpServer(api, web ? webSite(site) : undefined);
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    await db.close();
    throw error;
  }
  console.log('Who’s In? listening on http://127.0.0.1:' + port + (web ? '/' : '/api/health'));
  if (!demo && !sender && !login)
    console.log('Email is not set up. The sample trip works, but real plans need email settings. See docs/backend.md.');
  if (login && !sender)
    console.log('Sign-in works, but the codes for costs and payments need SMTP settings. See docs/backend.md.');
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => void db.close());
    // An analysis can take minutes. Do not let it keep the data folder until it ends.
    setTimeout(() => server.closeAllConnections(), 2000).unref();
    setTimeout(() => process.exit(1), 8000).unref();
  };
  // SIGHUP means that the terminal window was closed.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, stop);
}
main().catch((error: Failure) => {
  const known: Record<string, string> = {
    setting: 'A setting is missing or wrong. Check ' + error.names + ' in .env or in the command. See docs/backend.md.',
    configure_demo_only: 'API_DEMO_ONLY must be yes or no. Correct it in .env or in the command.',
    not_built: 'The web app is not built yet. Run npm run build:web first.',
    data_folder_in_use:
      'Another Who’s In? server already uses the data in ' + resolve(folder) + '. Keep using it, or stop it first.',
    EADDRINUSE:
      'Port ' + error.port + ' is already in use. Stop the program that uses it, or set PORT to another number.',
  };
  console.error(
    known[error.code ?? ''] ?? 'API startup failed. Check the database, port and local configuration.',
  );
  process.exitCode = 1;
});
