import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chatSchema } from '../src/chat.js';
import { prepare, preview, readImport } from '../src/client/imports/index.js';

function workspace(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'whos-in-import-test-'));
  try {
    run(dir);
  } finally {
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file));
    rmdirSync(dir);
  }
}

function cli(args: string[], input = '') {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/client/imports/cli.ts', ...args], {
    input,
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
}

test('stdin to private local review to plan JSON requires approval and never overwrites an existing output', () => {
  workspace((dir) => {
    const review = join(dir, 'draft.json'),
      output = join(dir, 'reviewed.json');
    const prep = cli(
      ['prepare', '-', '--format', 'paste', '--out', review],
      'Ayla: Lunch? write to a@example.test\nRia: Yes',
    );
    expect(prep.status).toBe(0);
    expect(prep.stdout).not.toMatch(/Ayla|a@example/);
    expect(statSync(review).mode & 0o777).toBe(0o600);
    const visible = cli(['preview', review, '--rows', 'r1,r2']);
    expect(visible.status).toBe(0);
    expect(visible.stdout).not.toMatch(/Ayla|a@example/);
    expect(JSON.parse(visible.stdout).reference[0]).toEqual({
      row: 'r1',
      sender: 'u1',
      alias: 'P1',
      message: 'm001',
    });
    const args = ['export', review, '--out', output];
    expect(cli(args).status).toBe(1);
    expect(existsSync(output)).toBe(false);
    args.push('--approve');
    expect(cli(args).status).toBe(0);
    const chat = chatSchema.parse(JSON.parse(readFileSync(output, 'utf8')));
    expect(chat).toEqual(JSON.parse(visible.stdout).chat);
    expect(statSync(output).mode & 0o777).toBe(0o600);
    expect(cli(args).status).toBe(1);
  });
}, 15_000);

test('errors omit paths, message content, author values, and raw parse errors', () => {
  workspace((dir) => {
    const marker = 'PRIVATE_TEST_MARKER';
    const broken = join(dir, marker + '.json');
    writeFileSync(broken, '{"content":"' + marker);
    const result = cli(['prepare', broken, '--out', join(dir, 'out.json')]);
    expect(result.status).toBe(1);
    expect(result.stderr).not.toMatch(/PRIVATE_TEST_MARKER|SyntaxError/);
    expect(result.stdout).toBe('');
    const unknown = cli(['prepare', '--' + marker]);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).not.toContain(marker);
  });
});

// Optional integration test because the platform SDK is not available on all hosts.
test.runIf(process.platform === 'darwin' && process.env.RUN_VISION_TEST === '1')(
  'offline Vision recognizes generated screenshot text, still requiring speaker review',
  () => {
    workspace((dir) => {
      const png = join(dir, 'example.png');
      execFileSync('/usr/bin/swift', ['-', png], {
        input: `import AppKit
let canvas = NSImage(size:NSSize(width:1200,height:400))
canvas.lockFocus()
NSColor.white.setFill()
NSRect(x:0,y:0,width:1200,height:400).fill()
for (i,t) in ["Alpha: Sunday picnic at noon?", "Beta: Count me in!"].enumerated() {
  (t as NSString).draw(at:NSPoint(x:70,y:230 - i*120),withAttributes:[.font:NSFont.systemFont(ofSize:50),.foregroundColor:NSColor.black])
}
canvas.unlockFocus()
try NSBitmapImageRep(data:canvas.tiffRepresentation!)!.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))`,
      });
      const d = prepare([readImport(png)]);
      expect(d.messages.map((m) => m.text)).toEqual(['Sunday picnic at noon?', 'Count me in!']);
      expect(preview(d).blocked).toEqual(['r1 needs review', 'r2 needs review']);
    });
  },
  120_000,
);
