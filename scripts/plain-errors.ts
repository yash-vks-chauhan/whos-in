import { dirname, relative } from 'node:path';

// A wrong option or a missing file ends a command with one sentence. A mistake in the code keeps its stack trace.
process.on('uncaughtException', (error: NodeJS.ErrnoException) => {
  const path = error.path ? relative(process.cwd(), error.path) : '';
  const known =
    error.constructor === Error ||
    ['ENOENT', 'EACCES', 'EISDIR', 'ENOTDIR', 'ERR_ASSERTION'].includes(error.code ?? '') ||
    error.code?.startsWith('ERR_PARSE_ARGS');
  console.error(
    error.code === 'ENOENT' && path.startsWith('.runs')
      ? `No saved reports in ${dirname(path)}. They are not part of the repository. See docs/benchmark.md.`
      : known
        ? error.message
        : error,
  );
  process.exit(1);
});
