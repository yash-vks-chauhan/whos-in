import { execute } from '../../agent.js';
import { OutputLimit, type Provider } from '../../contracts.js';
import { ollamaProvider } from '../../providers.js';
import { checkTrace } from '../../score.js';
import { checkDraft, exportChat, preview, type Draft } from '../imports/index.js';
import { startLocalAnalysis } from '../history/lock.js';

const maxRows = 180;

function windowFor(value: Draft, limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > maxRows)
    throw new Error('Choose a whole number of messages from 1 to 180.');
  const draft = checkDraft(value);
  if (draft.sources.length !== 1 || draft.sources[0]!.platform !== 'whatsapp')
    throw new Error('Use a single WhatsApp group for local analysis.');
  const rows = draft.messages
    .filter((m) => m.status !== 'exclude')
    .slice(-limit)
    .map((m) => m.id);
  if (!rows.length) throw new Error('No eligible messages in this group.');
  const selection = { rows, localOnly: true };
  const review = preview(draft, selection);
  if (review.selected + review.context.length > maxRows)
    throw new Error('Quoted context exceeds 180 messages. Choose a shorter window.');
  return { draft, selection, review };
}

// The CLI presents this exact redacted selection before any approved inference.
export function previewDraft(draft: Draft, limit: number) {
  return windowFor(draft, limit).review;
}

export async function analyzeDraft(
  value: Draft,
  limit: number,
  provider: Provider = ollamaProvider('qwen3.5:4b'),
) {
  if (provider.name !== 'ollama') throw new Error('WhatsApp analysis only supports local Ollama.');
  const { draft, selection, review } = windowFor(value, limit);
  if (!review.chat) throw new Error('Resolve the private review blockers before analysis.');
  const chat = exportChat(draft, { ...selection, approve: true });
  const finish = startLocalAnalysis();
  try {
    // execute runs the agent and closes the local SDK transport even on failure.
    // Do not load .env, use a hosted DSN or return model labels, free text or IDs from WhatsApp.
    const { roster, usage, trace } = await execute(chat, provider);
    if (trace.mode !== 'local' || !Object.values(usage).every((n) => Number.isSafeInteger(n) && n >= 0))
      throw new Error();
    return {
      messages: chat.messages.length,
      context: review.context.length,
      activities: roster.activities.map(({ id, count, people }) => ({
        id,
        count,
        people: people.map(({ participant, status, guests, evidence }) => ({
          participant,
          status,
          guests,
          evidence,
        })),
      })),
      // A question about a whole event or a list names no participant.
      questions: roster.questions.map(({ participant, activityId, messageId, reason }) => ({
        participant,
        activityId,
        messageId,
        reason,
      })),
      usage,
      trace: {
        mode: trace.mode,
        spans: trace.spans.length,
        verified: checkTrace(trace, usage),
        durationMs: trace.spans.find((s) => s.op === 'gen_ai.invoke_agent')?.durationMs ?? 0,
      },
    };
  } catch (error) {
    // "This chat is too long for the local model" helps, and names nobody.
    if (error instanceof OutputLimit) throw error;
    throw new Error('Local analysis failed. Check Ollama and the selected messages.');
  } finally {
    finish();
  }
}
