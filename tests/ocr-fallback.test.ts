import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { prepare, preview, readImport } from '../src/client/imports/index.js';

const run = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync: run }));

// Use an existing, small file as a stand-in. The mocked Swift runner never reads it.
const file = fileURLToPath(import.meta.url);
const read = () => readImport(file, { format: 'screenshot' });
const transcript = JSON.stringify([{ text: 'Kai: I can come', confidence: 1 }]);
const timeout = () => {
  throw Object.assign(new Error('PRIVATE_FILE'), { code: 'ETIMEDOUT', stdout: 'PRIVATE_TEXT' });
};

beforeEach(() => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }));
  run.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

test('regular OCR makes one local attempt and withholds the transcript for review', () => {
  run.mockReturnValueOnce(transcript);
  const result = read();
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]?.[1]).toEqual([expect.stringMatching(/vision\.swift$/), file]);
  expect(result.warnings).not.toContain('fast-ocr-after-timeout');
  expect(preview(prepare([result])).blocked).toEqual(['r1 needs review']);
});

test('a timed-out accurate pass receives one bounded local fast retry, never auto-approved', () => {
  run.mockImplementationOnce(timeout).mockReturnValueOnce(transcript);
  const result = read();
  const show = preview(prepare([result]));
  expect(show.blocked).toEqual(['r1 needs review']);
  expect(show.warnings).toContain('fast-ocr-after-timeout');
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[1]?.[1]).toEqual([...run.mock.calls[0]![1], '--fast']);
  for (const [i, [executable, , opts]] of run.mock.calls.entries()) {
    expect(executable).toBe('/usr/bin/swift');
    expect(opts.timeout).toEqual(i ? 20_000 : 90_000);
    expect(opts.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    expect(Object.keys(opts.env).sort()).toEqual(['HOME', 'PATH', 'TMPDIR']);
  }
});

test('after two timeouts the safe public error omits paths and subprocess output', () => {
  run.mockImplementation(timeout);
  expect(read).toThrow(/^Could not read screenshot locally\.[^_]+$/);
  expect(run).toHaveBeenCalledTimes(2);
});

test.each(['corrupt image', 'bad JSON', 'empty OCR'])('%s never triggers a retry', (reason) => {
  run.mockImplementation(() => {
    if (reason === 'corrupt image') throw Object.assign(Error('PRIVATE_FILE'), { code: 'EIO' });
    return reason === 'bad JSON' ? 'PRIVATE_TEXT' : '[]';
  });
  expect(read).toThrow(/^Could not read screenshot locally\.[^_]+$/);
  expect(run).toHaveBeenCalledTimes(1);
});

test('non-Mac systems stay offline and skip both paths', () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }));
  expect(read).toThrow(/requires macOS/);
  expect(run).not.toHaveBeenCalled();
});
