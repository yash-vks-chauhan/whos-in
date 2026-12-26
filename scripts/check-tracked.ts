// Check the actual Git index, including when it differs from the working tree.
// Never print the matched text. SDK fixture markers are intentionally short.
import { execFileSync } from 'node:child_process';

const git = (...args: string[]) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });
const excluded =
  /(?:^|\/)(?:local|\.runs|\.env(?:\..*)?|\.wwebjs_auth|\.wwebjs_cache|\.whos-in|\.vercel|node_modules)(?:\/|$)|\.(zip|db|sqlite|key|pem|env|log)$/iu;
const sensitive = [
  /-----BEGIN (?:ENCRYPTED |RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:sk-ant-|sk-proj-|gh[pousr]_|github_pat_|sntrys_)[A-Za-z0-9_-]{18,}/,
  /https:\/\/\w{12,}@\w+\.ingest/,
  /postgres(?:ql)?:\/\/[^/\s]+:[^/\s]{8,}@/,
  /\bAKIA[A-Z0-9]{16}/,
  /Bearer [A-Za-z0-9_=-]{28,}/,
];
let flagged = 0;
const paths = git('ls-files', '-z').toString().split('\0').filter(Boolean);
const index = git('ls-files', '-s', '-z').toString().split('\0').filter(Boolean);
if (!paths.length || paths.length !== index.length) throw Error('Expected a clean set of index entries.');
const ids = index.map((row) => row.split(' ')[1]!);
const data = execFileSync('git', ['cat-file', '--batch'], {
  input: ids.join('\n') + '\n',
  maxBuffer: 64 * 1024 * 1024,
});
let offset = 0;
for (const [i, path] of paths.entries()) {
  const end = data.indexOf(10, offset);
  const [id, type, size] = data.toString('ascii', offset, end).split(' ');
  if (id !== ids[i] || type !== 'blob' || !size || !/^\d+$/.test(size)) throw Error('Invalid Git metadata.');
  const body = data.toString('latin1', end + 1, end + 1 + Number(size));
  offset = end + 2 + Number(size);
  if ((path !== '.env.example' && excluded.test(path)) || sensitive.some((rule) => rule.test(body)))
    flagged++;
}
if (flagged) throw Error(String(flagged) + ' tracked files require a private-data review.');
console.log('Checked ' + paths.length + ' tracked files. No blocked path or credential pattern found.');
