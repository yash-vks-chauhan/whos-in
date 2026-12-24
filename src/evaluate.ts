import { execute } from './agent.js';
import { fail, getProvider, loadChat, options } from './runtime.js';
import { checkTrace, expected, score } from './score.js';

async function main() {
  const config = options();
  if (config.help) {
    console.log('npm run evaluate -- [example] [--provider ollama|anthropic|openai] [--model ID] [--json] [--local-trace]');
    return;
  }
  if (config.file && !Object.hasOwn(expected, config.file)) throw new Error('Evaluation accepts built-in examples only.');
  const model = getProvider(config.provider, config.model);
  const cases = config.file ? [config.file] : Object.keys(expected);
  const reports = [];
  for (const name of cases) {
    try {
      const { roster, trace, usage, model: actual, proposal } = await execute(loadChat(name), model, config.dsn);
      const result = score(name, roster);
      const traced = checkTrace(trace, usage);
      reports.push({
        name, ...result, traced, model: actual, usage, trace,
        rawConfirmations: proposal.updates.filter(u => u.status === 'confirmed').length,
      });
      if (!config.json) {
        console.log([name, result.correct ? 'PASS' : 'FAIL', traced ? 'trace OK' : 'trace incomplete',
          trace.mode, trace.traceId, usage.input + usage.output + ' tokens'].join('  '));
        if (!result.correct) console.log(JSON.stringify(result));
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : 'Run failed';
      reports.push({ name, correct: false, traced: false, error });
      if (!config.json) console.error(name, error);
    }
  }
  const passed = reports.filter(r => r.correct && r.traced).length;
  if (config.json) console.log(JSON.stringify({ provider: model.name, passed, reports }, null, 2));
  else console.log(passed + '/' + cases.length + ' passed roster and trace checks.');
  if (passed !== cases.length) process.exitCode = 1;
}

main().catch(fail);
