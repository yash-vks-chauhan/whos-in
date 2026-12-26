// The Sentry SDK uses process-wide state even when using the local transport.
let running = false;
export function startLocalAnalysis() {
  if (running) throw Error('A local analysis is already running.');
  running = true;
  return () => {
    running = false;
  };
}
