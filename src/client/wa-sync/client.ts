import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import wweb from 'whatsapp-web.js';
import qr from 'qrcode-terminal';
import { privateDir } from './account.js';

function chrome() {
  const path = [
    process.env.WHOS_CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find((p) => p && existsSync(p));
  if (!path) throw Error('Install Chrome or set WHOS_CHROME_PATH.');
  return path;
}

export function clientFor(root: string) {
  const auth = privateDir(join(root, 'browser'));
  privateDir(join(auth, 'session'));
  // Do not borrow a personal browser profile or expose a remote debugging port.
  // Version 1.34.8 accepts false at runtime to retain Chrome's native user agent.
  const strategy = new wweb.LocalAuth({ dataPath: auth });
  const client = new wweb.Client({
    authStrategy: strategy,
    webVersionCache: { type: 'none' },
    deviceName: "Who's In?",
    browserName: 'Chrome',
    userAgent: false as unknown as string,
    takeoverOnConflict: false,
    authTimeoutMs: 45000,
    qrMaxRetries: 5,
    puppeteer: {
      executablePath: chrome(),
      headless: true,
      pipe: true,
      env: Object.fromEntries(
        [
          'HOME',
          'PATH',
          'LANG',
          'LC_ALL',
          'TMPDIR',
          'DISPLAY',
          'XAUTHORITY',
          'XDG_RUNTIME_DIR',
          'WAYLAND_DISPLAY',
        ].flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]!]])),
      ),
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      args: ['--disable-extensions', '--disable-sync'],
    },
  });
  // The patched Puppeteer 25 dependency exposes .connected. wwebjs 1.34.8
  // still calls .isConnected() in both destroy() and logout(). Bridge only
  // this client's browser to ensure that shutdown releases the profile.
  const initialized = strategy.afterBrowserInitialized.bind(strategy);
  strategy.afterBrowserInitialized = async () => {
    await initialized();
    const browser = client.pupBrowser;
    if (browser && !('isConnected' in browser))
      Object.defineProperty(browser, 'isConnected', { value: () => browser.connected });
  };
  return client;
}
export function qrImage(value: string) {
  let image = '';
  if (!value || value.length > 4096) throw Error('Invalid QR payload.');
  qr.generate(value, { small: true }, (code) => {
    image = code;
  });
  if (!image.trim()) throw Error('QR rendering failed.');
  return image;
}

// Exercise real browser startup, public WhatsApp Web and terminal QR rendering
// without displaying, logging, linking or reusing any account.
export async function doctor() {
  const root = mkdtempSync(join(tmpdir(), 'whos-in-qr-check-'));
  let client: ReturnType<typeof clientFor> | undefined;
  let timeout: NodeJS.Timeout | undefined;
  try {
    client = clientFor(root);
    const c = client;
    return await new Promise<boolean>((resolve) => {
      timeout = setTimeout(() => resolve(false), 65000);
      c.once('qr', (value: string) => {
        try {
          resolve(qrImage(value).split('\n').length > 10);
        } catch {
          resolve(false);
        }
      });
      for (const event of ['ready', 'auth_failure', 'disconnected', 'error'])
        c.once(event, () => resolve(false));
      void c.initialize().catch(() => resolve(false));
    });
  } finally {
    clearTimeout(timeout);
    await client?.destroy().catch(() => {});
    if (client?.pupBrowser?.connected) await client.pupBrowser.close();
    if (client?.pupBrowser?.connected) throw Error('Disposable browser did not exit.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
