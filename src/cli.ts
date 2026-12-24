import { execute } from './agent.js';
import { examples, fail, getProvider, loadChat, options } from './runtime.js';

async function main() {
  const config = options();
  if (config.help) {
    console.log([
      'npm run plan -- [example|path.json|chat.txt] [--provider ollama|anthropic|openai] [--model ID]',
      'Use a chronological JSON excerpt or a WhatsApp text export without media.',
      'Examples: ' + examples.join(', ') + '. Default: original.',
      '--json          Output the final roster, usage and safe trace summary as JSON',
      '--local-trace   Use the Sentry SDK without sending spans to a server',
      '--allow-cloud   Confirm sending your selected custom chat text to a cloud provider',
    ].join('\n'));
    return;
  }
  const chat = loadChat(config.file ?? 'original', config.provider !== 'ollama', config['allow-cloud']);
  const provider = getProvider(config.provider, config.model);
  const { roster, model, usage, trace } = await execute(chat, provider, config.dsn);
  if (config.json) {
    console.log(JSON.stringify({ roster, provider: provider.name, model, usage, trace }, null, 2));
  } else {
    console.log('Who’s In?  ·  Attendance preview\n');
    for (const a of roster.activities) {
      console.log(a.label + ' [' + a.id + ']  ·  ' + a.count + ' confirmed');
      for (const p of a.people) {
        const guest = p.guests ? ' +' + p.guests : '';
        console.log('  ' + p.name + ' (' + p.participant + ')' + guest + '  ·  ' + p.status + '  ·  ' + p.evidence.join(' → '));
      }
    }
    if (!roster.activities.length) console.log('No activities identified.');
    if (roster.questions.length) console.log('\nNeeds review');
    for (const q of roster.questions) console.log('  [' + q.messageId + '] ' + q.question);
    console.log('\n' + provider.name + ' / ' + model + '  ·  ' + usage.input + ' input + ' + usage.output + ' output tokens');
    const status = !trace.flushed ? 'flush failed' : trace.mode === 'local' ? 'local only' : 'sent to ingestion endpoint';
    console.log('Sentry SDK (' + status + ')  ·  ' + trace.traceId);
    for (const span of trace.spans) console.log('  ' + span.name + '  ·  ' + span.durationMs + ' ms');
  }
  if (!trace.flushed) process.exitCode = 2;
}

main().catch(fail);
