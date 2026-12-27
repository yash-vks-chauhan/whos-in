import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { HistoryError } from '../src/client/history/input.js';
import { Consent, lockProfile, privateDir } from '../src/client/wa-sync/account.js';
import { clientFor, doctor, qrImage } from '../src/client/wa-sync/client.js';
import { attach } from '../src/client/wa-sync/connection.js';
import { commands, help, list } from '../src/client/wa-sync/commands.js';
import { OutputLimit } from '../src/contracts.js';

const intro = [
  'npm run whatsapp:sync                      link or resume in a private terminal',
  'npm run whatsapp:sync -- --doctor          check an isolated, signed-out browser',
  'Unofficial WhatsApp connector. Account restrictions are possible. Use a test account.',
  'Linking gives this browser access to the account. Only selected groups enter Who’s In?.',
  'Choose groups whose participants agreed. Sync runs while this command is open.',
].join('\n');

type Reason = 'quit' | 'logout' | 'unlink' | 'offline' | 'fault';
type Client = ReturnType<typeof clientFor>;

async function shutdown(client: Client, reason: Reason) {
  if (reason === 'unlink') {
    try {
      await client.logout();
      console.log('Session unlinked.');
    } catch {
      console.error('Could not confirm logout. Unlink this session from WhatsApp on your phone.');
    }
  }
  await client.destroy().catch(() => {});
  if (client.pupBrowser?.connected) await client.pupBrowser.close();
}

async function connect(root: string) {
  const consent = new Consent(root);
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    historySize: 0,
  });
  rl.setPrompt('wa> ');
  let end: ((reason: Reason) => void) | undefined;
  let input: ReturnType<typeof commands> | undefined;
  let linked = false,
    finished = false,
    retries = 0;
  const quit = () => {
    finished = true;
    end?.('quit');
  };
  const say = (line: string) => {
    console.log(line);
    if (!finished) rl.prompt(true);
  };
  const clear = () => process.stdout.write('\x1b[2J\x1b[H');
  rl.on('close', quit);
  rl.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  process.on('SIGHUP', quit);
  rl.on('line', (line) => {
    const text = line.trim();
    if (text === 'quit' || text === 'exit') return quit();
    if (text === 'logout') {
      // Invalidate every outstanding operation before awaiting browser logout.
      try {
        consent.reset();
      } catch {
        return end?.('fault');
      }
      finished = true;
      end?.('unlink');
      return;
    }
    const run = input;
    if (!run) return say('Waiting for a ready session. Type quit to stop.');
    void run(text)
      .then((result) => {
        if (run === input && result && !finished) say(result);
      })
      .catch((error: unknown) => {
        if (run !== input || finished) return;
        // These two name row IDs at most, never a person or a message.
        const known = error instanceof HistoryError || error instanceof OutputLimit;
        say(
          known
            ? error.message
            : 'Command failed. Check selection, local storage, review limits and Ollama as applicable.',
        );
      });
  });
  try {
    while (!finished) {
      const client = clientFor(root);
      let deadline: NodeJS.Timeout | undefined;
      let settled = false;
      const wait = new Promise<Reason>((resolve) => {
        end = (reason) => {
          if (settled) return;
          settled = true;
          input = undefined;
          events.stop();
          resolve(reason);
        };
      });
      const events = attach(client, consent, {
        qr: (value) => {
          input = undefined;
          linked = false;
          clearTimeout(deadline);
          // Render only to a private interactive terminal. No raw QR payloads in logs or files.
          clear();
          console.log(
            'WhatsApp > Linked Devices > Link a Device. Keep this QR private. Type quit to cancel.',
          );
          process.stdout.write('\x1b[97;40m' + qrImage(value) + '\x1b[0m\n');
        },
        paired: () => {
          clear();
          console.log('Paired. Checking group membership.');
          clearTimeout(deadline);
          deadline = setTimeout(() => events.offline(), 90000);
        },
        ready: (sync) => {
          clearTimeout(deadline);
          linked = true;
          retries = 0;
          input = commands(sync, events.refresh);
          say(list(sync) + '\nUse select CODE for new messages. Type help for commands.');
        },
        notice: say,
        closed: (reason) => end?.(reason),
      });
      deadline = setTimeout(() => events.offline(), 90000);
      const started = client
        .initialize()
        .then(() => {
          if (!settled) client.pupBrowser?.once('disconnected', events.offline);
        })
        .catch(() => events.offline());
      const reason = await wait;
      clearTimeout(deadline);
      events.stop();
      if (!linked) clear();
      if (!client.pupBrowser) {
        // initialize can be awaiting Chrome launch when a user cancels.
        await Promise.race([started, new Promise<void>((resolve) => setTimeout(resolve, 5000).unref())]);
      }
      await shutdown(client, reason);
      if (reason === 'unlink' || reason === 'quit') break;
      if (reason === 'logout') {
        console.log('Session ended. Link again and choose groups.');
        break;
      }
      if (reason === 'fault') throw Error();
      if (!linked || ++retries > 3) throw Error();
      const delay = 2 ** retries;
      console.log('Connection lost. Retrying in ' + delay + ' seconds.');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay * 1000);
        end = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  } finally {
    finished = true;
    process.off('SIGTERM', quit);
    process.off('SIGHUP', quit);
    rl.close();
  }
}

async function main() {
  process.umask(0o077);
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--doctor') {
    const ok = await doctor();
    console.log(
      ok
        ? 'Signed-out WhatsApp Web QR generation passed. No account linked.'
        : 'QR check failed. Check Chrome and network access.',
    );
    if (!ok) process.exitCode = 1;
    return;
  }
  if (args.length) {
    if (args.length !== 1 || !['-h', '--help'].includes(args[0]!)) process.exitCode = 1;
    console.log(intro + '\n\n' + help);
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('Use an interactive terminal. QR and group details cannot be redirected.');
    process.exitCode = 1;
    return;
  }
  console.log(intro);
  const root = privateDir(join(privateDir(join(homedir(), '.whos-in')), 'whatsapp'));
  const unlock = lockProfile(root);
  try {
    await connect(root);
  } finally {
    unlock();
  }
}

main().catch(() => {
  console.error(
    'WhatsApp sync stopped. Check Chrome, the network, private folder permissions and other running sessions. Run npm run whatsapp:sync -- --doctor to test pairing.',
  );
  process.exitCode = 1;
});
