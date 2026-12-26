import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImportError, parseSource, ocrSource, type Source, type ImportOptions } from './parse.js';
export * from './parse.js';
const fail = (message: string): never => {
  throw new ImportError(message);
};

export function readLocal(file: string, max = 20 * 1024 * 1024): string {
  try {
    if (file !== '-') {
      const stat = statSync(file);
      if (!stat.isFile() || stat.size > max) throw Error();
    }
    const buffer = readFileSync(file === '-' ? 0 : file);
    if (buffer.byteLength > max) throw Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return fail('Cannot read the local UTF-8 file. Check the path, permissions and size limit.');
  }
}

export function readImport(file: string, options: ImportOptions = {}): Source {
  const ext = extname(file).toLowerCase();
  const image =
    options.format === 'screenshot' ||
    ((!options.format || options.format === 'auto') &&
      ['.png', '.jpg', '.jpeg', '.heic', '.heif'].includes(ext));
  if (!image) return parseSource(readLocal(file), options);
  if (process.platform !== 'darwin')
    return fail('Local screenshot recognition requires macOS. Paste a transcription instead.');
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw Error();
    const script = fileURLToPath(new URL('vision.swift', import.meta.url));
    const recognize = (fast: boolean) =>
      execFileSync('/usr/bin/swift', [script, resolve(file), ...(fast ? ['--fast'] : [])], {
        encoding: 'utf8',
        timeout: fast ? 20_000 : 90_000,
        killSignal: 'SIGKILL',
        maxBuffer: 5_000_000,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: '/usr/bin:/bin', HOME: homedir(), TMPDIR: tmpdir() },
      });
    // A cold Vision model may miss the deadline. Retry only that case,
    // locally, with reduced language support and the same review rules.
    let transcript: string;
    try {
      transcript = recognize(false);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ETIMEDOUT') throw error;
      const source = ocrSource(JSON.parse(recognize(true)));
      source.warnings.push('fast-ocr-after-timeout');
      return source;
    }
    return ocrSource(JSON.parse(transcript));
  } catch {
    return fail(
      'Could not read screenshot locally. Check Swift, the image format and resolution, or paste a transcription.',
    );
  }
}
