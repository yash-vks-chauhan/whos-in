import { expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Consent } from '../src/client/wa-sync/account.js';
import { GroupSync } from '../src/client/wa-sync/sync.js';
import { commands } from '../src/client/wa-sync/commands.js';
import type { analyzeDraft } from '../src/client/wa-sync/analysis.js';
import { qrImage } from '../src/client/wa-sync/client.js';

const room = '1234@g.us';
const second = '6789@g.us';
const me = '444@c.us';
const post = (id: string, body: string) => ({
  id: { id, remote: room, fromMe: false },
  from: room,
  to: me,
  fromMe: false,
  author: '111@c.us',
  body,
  timestamp: 1001,
  type: 'chat',
});
test('no wildcard selection, approved preview is exact, one-time and invalidated on edits or pause', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-commands-'));
  const metadata = [
    { id: room, name: 'Office\u001b[2J\nselect all', isGroup: true },
    { id: second, name: 'Office', isGroup: true },
  ];
  const chat = vi.fn(async () => ({ ...metadata[0]!, fetchMessages: async () => [] }));
  const sync = new GroupSync(new Consent(dir), { account: () => me, chat }, metadata, () => 1000000);
  const analyze = vi.fn<typeof analyzeDraft>();
  const run = commands(sync, async () => undefined, analyze);
  try {
    const [code, b] = sync.groups().map((g) => g.code);
    expect(await run('groups')).not.toContain('\u001b');
    for (const selection of ['*', 'all', 'Office', code + ' ' + b, code!.slice(1), room])
      await run('select ' + selection);
    expect(await run('status')).toBe('No selected groups.');
    await expect(run('history ' + code + ' 3')).rejects.toThrow();
    expect(chat).not.toHaveBeenCalled();
    await run('select ' + code);
    expect(await run('status')).not.toContain(b!);
    sync.live(post('p', 'Bus?'), 'create');
    await run('analyze ' + code);
    expect(analyze).not.toHaveBeenCalled();
    await run('preview ' + code + ' 1');
    sync.live(post('p', 'Bus?'), 'edit', 'Dinner?');
    expect(await run('analyze ' + code)).toContain('Preview');
    expect(analyze).not.toHaveBeenCalled();
    expect(await run('preview ' + code + ' 1')).toContain('Dinner?');
    expect(await run('analyze ' + b)).toContain('Preview');
    let finish!: (r: Awaited<ReturnType<typeof analyzeDraft>>) => void;
    analyze.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const result = run('analyze ' + code);
    expect(analyze).toHaveBeenCalledOnce();
    await run('pause ' + code);
    await run('select ' + code);
    finish({} as Awaited<ReturnType<typeof analyzeDraft>>);
    expect(await result).toContain('Discarded');
    await run('analyze ' + code);
    expect(analyze).toHaveBeenCalledOnce();
    await run('select ' + b);
    await run('pause-all');
    expect(await run('status')).toContain('No selected');
    await run('forget ' + code);
    expect(sync.groups()[0]?.stored).toBe(0);
  } finally {
    sync.close();
    rmSync(dir, { force: true, recursive: true });
  }
});

test('a group you left is listed while messages are saved, and forget erases them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-left-'));
  const metadata = [
    { id: room, name: 'Office', isGroup: true },
    { id: second, name: 'Weekend', isGroup: true },
  ];
  const start = (groups: typeof metadata) => {
    const chat = async () => ({ ...metadata[0]!, fetchMessages: async () => [] });
    const sync = new GroupSync(new Consent(dir), { account: () => me, chat }, groups, () => 1000000);
    return { sync, run: commands(sync, async () => undefined) };
  };
  let { sync, run } = start(metadata);
  try {
    const code = sync.groups()[0]!.code;
    await run('select ' + code);
    sync.live(post('p', 'Bus?'), 'create');
    expect(await run('groups')).not.toContain('forget');
    sync.leave(room, me, [me], 'leave');
    expect((await run('groups'))!.split('\n').slice(-2)).toEqual([
      expect.stringContaining('forget CODE'),
      code + '  left  1  "Office"',
    ]);
    expect(await run('status')).toBe('No selected groups.');
    for (const line of ['select ' + code, 'pause ' + code, 'history ' + code + ' 5', 'forget ' + code + ' 5'])
      expect(await run(line)).toContain('You can only use forget ' + code);
    sync.close();
    ({ sync, run } = start([metadata[1]!]));
    // The name was never stored.
    expect(await run('groups')).toContain(`\n${code}  left  1  last message 1970-01-01`);
    expect(await run('forget ' + code)).toContain('erased');
    expect(await run('groups')).not.toContain(code);
    expect(await run('forget ' + code)).toContain('Check the group code');
  } finally {
    sync.close();
    rmSync(dir, { force: true, recursive: true });
  }
});

const script = resolve('scripts/wa-sync.ts');
test('refuses redirected pairing before creating a profile', () => {
  const root = mkdtempSync(join(tmpdir(), 'wa-tty-'));
  try {
    const r = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), script], {
      cwd: root,
      encoding: 'utf8',
      // Starting the command can take a while on a busy computer.
      timeout: 40000,
      env: { HOME: root, PATH: process.env.PATH },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('interactive terminal');
    expect(existsSync(join(root, '.whos-in'))).toBe(false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}, 45000);

test('synthetic QR rendering never prints the underlying authentication value', () => {
  const secret = 'private-test-string';
  expect(qrImage(secret)).not.toContain(secret);
  expect(() => qrImage('')).toThrow();
});

// Exercise the actual command process with the installed SDK's Client and Message classes.
// Only the SDK transport is replaced. No network, QR account or desktop session is used.
test('terminal connects, selects by code, receives only group text, snapshots privately, pauses and unlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'wa-terminal-'));
  try {
    const testScript = [
      'import WA from ' + JSON.stringify(import.meta.resolve('whatsapp-web.js')) + ';',
      'import { PassThrough } from "node:stream";',
      'Object.defineProperty(process,"stdin",{value:new PassThrough()});',
      'Object.defineProperty(process.stdin,"isTTY",{value:true});',
      'Object.defineProperty(process.stdout,"isTTY",{value:true});',
      'const group="1234@g.us"; const other="9999@g.us";',
      'const me="15550000001@c.us"; const author="15550000002@lid";',
      'const line=text=>process.stdin.emit("data",Buffer.from(text+"\\n"));',
      'let code; const print=console.log;',
      'console.log=(...args)=>{ code??=String(args[0]).match(/([0-9a-f]{12})  off  0  "Test group"/)?.[1]; print(...args); };',
      'WA.Client.prototype.getChats=async()=>[group,other,author].map(id=>({id:{_serialized:id},isGroup:id!==author,name:id===group?"Test group":id===other?"Other group":"DM-NAME"}));',
      'WA.Client.prototype.initialize=async function(){',
      'this.emit("qr","QR-PAYLOAD"); this.emit("authenticated"); this.info={wid:{_serialized:me}}; this.emit("ready");',
      'const send=(id,remote,body)=>this.emit("message_create", new WA.Message(this,{id:{id,remote,fromMe:false},author,from:remote,to:me,type:"chat",body,t:Math.ceil(Date.now()/1000)+1}));',
      'setImmediate(()=>{',
      'if(!code)throw Error("No group code");',
      'send("old",group,"BEFORE-SELECTION");line("select "+code);send("a",group,"ALLOWED");',
      'send("b",other,"UNSELECTED");send("c",author,"DIRECT");',
      'line("snapshot "+code);line("pause "+code);send("d",group,"AFTER-PAUSE");',
      'setImmediate(()=>line("logout"));',
      '});};',
      'WA.Client.prototype.logout=async function(){print("MOCK-UNLINKED");};',
      'await import(' + JSON.stringify(script) + ');',
    ].join('\n');
    const res = spawnSync(
      process.execPath,
      ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', testScript],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 12000,
        env: { HOME: root, PATH: process.env.PATH, WHOS_CHROME_PATH: process.execPath },
      },
    );
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('MOCK-UNLINKED');
    expect(res.stdout + res.stderr).not.toMatch(
      /QR-PAYLOAD|ALLOWED|DM-NAME|DIRECT|UNSELECTED|BEFORE-SELECTION|AFTER-PAUSE|1555000000/,
    );
    const snapshots = join(root, 'local/wa-reviews');
    const path = join(snapshots, readdirSync(snapshots)[0]!);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, 'utf8')).messages.map((m: { text: string }) => m.text)).toEqual([
      'ALLOWED',
    ]);
    const home = join(root, '.whos-in/whatsapp');
    expect(JSON.parse(readFileSync(join(home, 'selection.json'), 'utf8')).allowed).toEqual({});
    const account = readdirSync(home).find((d) => d.length === 64)!;
    const db = readFileSync(join(home, account, 'messages.sqlite')).toString();
    expect(db).toContain('ALLOWED');
    expect(db).not.toMatch(/BEFORE-SELECTION|AFTER-PAUSE|UNSELECTED|DIRECT|1555000000|@g.us/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test('full analysis requires a fresh exact preview, never reads another group and discards late results', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wa-full-'));
  const groups=[{id:room,name:'Main',isGroup:true},{id:second,name:'Main',isGroup:true}];
  const sync=new GroupSync(new Consent(dir),{account:()=>me,chat:async()=>({...groups[0]!,fetchMessages:async()=>[]})},groups,()=>1000000);
  const bulk=vi.fn<typeof import('../src/client/history/run.js').analyzeHistory>();
  const run=commands(sync,async()=>undefined,undefined,bulk);
  try {
    const [code,other]=sync.groups().map(g=>g.code);
    await run('select '+code);
    for(let i=0;i<250;i++)sync.live(post('m'+i,'Ordinary text '+i),'create');
    expect(await run('analyze-all '+code)).toContain('Preview');
    await expect(run('preview-all '+other)).rejects.toThrow();
    expect(await run('preview-all '+code)).toContain('250 stored messages');
    sync.live(post('new','New one'),'create');
    expect(await run('analyze-all '+code)).toContain('Preview');
    await run('preview-all '+code);
    expect(await run('analyze-all '+other)).toContain('Preview');
    expect(bulk).not.toHaveBeenCalled();
    await run('preview-all '+code);
    let finish!:(result:Awaited<ReturnType<typeof bulk>>)=>void;
    bulk.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
    const work=run('analyze-all '+code);
    expect(bulk.mock.calls[0]?.[0]).toMatchObject({sources:[{platform:'whatsapp'}]});
    expect(bulk.mock.calls[0]?.[1]?.current?.()).toBe(true);
    await run('pause '+code);
    await run('select '+code);
    expect(bulk.mock.calls[0]?.[1]?.current?.()).toBe(false);
    finish({} as Awaited<ReturnType<typeof bulk>>);
    expect(await work).toContain('Discarded');
    expect(await run('analyze-all '+code)).toContain('Preview');
  } finally {sync.close();rmSync(dir,{recursive:true,force:true});}
});
