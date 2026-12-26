import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { supabaseLogin } from './supabase.js';
import { getProvider } from '../runtime.js';
import { createApi } from './api.js';
import { httpServer } from './http.js';
import { database } from './db.js';
import { smtp, token } from './auth.js';
import { claudeVision } from './analysis.js';
import { webSite } from './site.js';

async function main() {
  if (existsSync('.env')) process.loadEnvFile();
  process.umask(0o077);
  const remote = process.env.DATABASE_URL;
  let secret = process.env.ACCESS_SECRET;
  if (!remote) {
    mkdirSync('local', { recursive: true, mode: 0o700 });
    if (!secret) {
      const file = 'local/api-secret';
      if (!existsSync(file)) writeFileSync(file, token(), { mode: 0o600, flag: 'wx' });
      secret = readFileSync(file, 'utf8').trim();
    }
  }
  if (!secret || secret.length < 32) throw Error();
  const db = await database({
    url: remote,
    dir: 'local/postgres',
    migrate: process.env.MIGRATE_DATABASE === 'yes',
  });
  const provider = process.env.API_PROVIDER ?? 'ollama';
  const api = createApi(
    db,
    process.env.API_DEMO_ONLY === 'yes'
      ? { secret, publicDemo: true }
      : {
          secret,
          sender: smtp(),
          login: supabaseLogin(),
          provider:
            provider === 'off' ? undefined : getProvider(provider, process.env.API_MODEL || undefined),
          dsn: process.env.API_SENTRY === 'yes' ? process.env.SENTRY_DSN : undefined,
          vision: process.env.API_CLOUD_VISION === 'yes' ? claudeVision : undefined,
        },
  );
  const web = process.argv.includes('--web');
  const server = httpServer(api, web ? webSite(process.env.API_DEMO_ONLY === 'yes' ? { mode: 'public' } : {
    mode: 'connected',
    analysis: provider === 'off' ? undefined : provider === 'ollama' ? 'device' : 'cloud',
    email: Boolean(smtp() || supabaseLogin()),
  }) : undefined);
  const port = Number(process.env.PORT ?? 4317);
  server.listen(port, '127.0.0.1', () =>
    console.log('Who’s In? listening on http://127.0.0.1:' + port + (web ? '/' : '/api/health')),
  );
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => void db.close()));
}
main().catch(() => {
  console.error('API startup failed. Check the database, port and local configuration.');
  process.exitCode = 1;
});
