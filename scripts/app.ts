import './plain-errors.js';
import { existsSync } from 'node:fs';
import { createApi } from '../src/server/api.js';
import { database } from '../src/server/db.js';
import { token } from '../src/server/auth.js';
import { webSite } from '../src/server/site.js';
import { httpServer } from '../src/server/http.js';
import { ollamaProvider } from '../src/providers.js';
import { readScreenshot } from './local-ocr.js';

// This local sandbox deliberately ignores .env, production data and mail settings.
// Closing the process discards its disposable database.
process.umask(0o077);
const publicDemo = process.argv.includes('--public-demo');
const port = Number(process.env.WHOS_WEB_PORT || 4321);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('WHOS_WEB_PORT must be a port number such as 4321.');
if (!existsSync('dist/web/index.html')) throw Error('The web app is not built yet. Run npm run build:web first.');
const nativeOCR = process.platform === 'darwin';
const site = webSite(publicDemo ? { mode:'public' } : { mode:'local', analysis:'device', nativeOCR });
const db = await database();
const api = createApi(db, publicDemo ? { secret:token(), publicDemo:true } : {
  secret:token(), localSandbox:true, provider:ollamaProvider('qwen3.5:4b',true,'cpu'),
  localOcr:nativeOCR ? readScreenshot : undefined,
});
const server = httpServer(api,site);
server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE'
    ? 'Port ' + port + ' is already in use. The preview may already be open. To open another one, set WHOS_WEB_PORT to another number.'
    : 'Unable to open the local preview. Check WHOS_WEB_PORT.');
  void db.close();
  process.exitCode=1;
});
server.listen(port,'127.0.0.1', () => {
  console.log('Who’s In? · http://127.0.0.1:' + port + '/ · ' +
    (publicDemo ? 'Restricted demo' : 'Local sandbox') + ' · Simulated mail');
});
for (const signal of ['SIGTERM','SIGINT']) process.once(signal,() => {
  server.closeIdleConnections();
  server.close(() => void db.close());
});
