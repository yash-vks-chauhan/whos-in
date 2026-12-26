import { isDeepStrictEqual } from 'node:util';
import { prepare, type Source } from '../src/client/imports/index.js';
import { requireApproval, stageHistory, type HistorySource } from '../src/client/history/input.js';
import { analyzeHistory, type HistoryReport } from '../src/client/history/run.js';
import { verifyHistory } from '../src/client/history/plan.js';
import { digest } from '../src/history/windows.js';
import type { Provider } from '../src/contracts.js';

// Only these authored messages are labelled. Row numbers start at one within
// the fixture. A final reply can cancel one activity and confirm another.
type Status = 'confirmed' | 'tentative' | 'cancelled';
type Fixture = {
  rows: [speaker: number, text: string, replyTo?: number][];
  invitations: number[];
  decisions: [invitation: number, last: number, status: Status, guests: number][];
  reviews: number[];
};

function linked(a?: number, b?: number): Fixture {
  return {
    rows: [
      [1, 'Who needs a seat in the airport cab?'],
      [1, 'Who is joining dinner at the cafe?'],
      [2, 'Me', a],
      [3, 'Me', b],
    ],
    invitations: [1, 2],
    decisions:
      a && b
        ? [
            [a, 3, 'confirmed', 0],
            [b, 4, 'confirmed', 0],
          ]
        : [],
    reviews: a && b ? [] : [3, 4],
  };
}
const controls: Record<string, Fixture> = {
  linked: linked(1, 2),
  swapped: linked(2, 1),
  unthreaded: linked(),
  revision: {
    rows: [
      [1, 'Who is joining the Saturday hike?'],
      [1, 'Who is coming to Sunday lunch?'],
      [2, "I'm coming to the Saturday hike."],
      [2, 'Cancel my Saturday hike. Count me in for Sunday lunch instead.'],
      [3, "I'll come to Sunday lunch with one guest."],
      [3, 'Thanks!'],
    ],
    invitations: [1, 2],
    decisions: [
      [1, 4, 'cancelled', 0],
      [2, 4, 'confirmed', 0],
      [2, 5, 'confirmed', 1],
    ],
    reviews: [5],
  },
  roster: {
    rows: [
      [1, 'Who wants to play badminton tonight?'],
      [2, 'Count me in', 1],
      [3, 'Main bhi', 1],
      [4, 'Maybe, I will confirm later', 1],
      [5, 'Players\n1. Terry\n2. Rae\n3. Dev', 1],
      [2, "Cancel my badminton spot. I can't make it.", 1],
    ],
    invitations: [1],
    decisions: [
      [1, 6, 'cancelled', 0],
      [1, 3, 'confirmed', 0],
      [1, 4, 'tentative', 0],
    ],
    reviews: [5],
  },
};
export const controlNames = Object.freeze(Object.keys(controls));

// Pick one contiguous excerpt before any model calls. All five variations
// use the same background. Replace absolute times and use disjoint aliases.
// The original draft and its saved interpretation are never changed.
function background(src: HistorySource | undefined) {
  const records: Source['records'] = [];
  if (!src) return records;
  const n = Math.min(src.rows.length, 48);
  const start =
    Number.parseInt(digest(['context-v1', src.review]).slice(0, 8), 16) % (src.rows.length - n + 1);
  let bytes = 0;
  for (const row of src.rows.slice(start, start + n)) {
    const weight = Buffer.byteLength(JSON.stringify(row.text)) + 36;
    if (bytes + weight > 5400) {
      if (records.length) break;
      continue;
    }
    bytes += weight;
    records.push({
      author: 'ContextSpeaker' + row.speaker,
      text: row.text,
      nativeId: row.id,
      parent: row.parent,
    });
  }
  if (!records.length) throw Error('No bounded excerpt available.');
  return records;
}
function build(prefix: Source['records'], fixture: Fixture) {
  const records = prefix.concat(
    fixture.rows.map(([speaker, text, replyTo], i) => ({
      author: 'FixtureSpeaker' + speaker,
      nativeId: 'control' + (i + 1),
      text,
      ...(replyTo ? { parent: 'control' + replyTo } : {}),
    })),
  );
  return prepare([{ platform: 'whatsapp', records, warnings: [] }]);
}

export function scoreControl(
  name: string,
  offset: number,
  result: Pick<HistoryReport, 'activities' | 'questions'>,
) {
  if (!Object.hasOwn(controls, name) || !Number.isSafeInteger(offset) || offset < 0)
    throw Error('Unknown control or boundary.');
  const key = controls[name]!;
  const at = (row: string) => {
    const n = Number(row.slice(1)) - offset;
    return n > 0 && n <= key.rows.length ? n : 0;
  };
  // A background response to a fictional activity or the reverse is an
  // error. Return no real row IDs, speaker IDs, questions or evidence.
  const invitations = result.activities
    .map((a) => at(a.id))
    .filter(Boolean)
    .sort((a, b) => a - b);
  const decisions: Fixture['decisions'] = [];
  let crossed = 0;
  for (const a of result.activities) {
    for (const p of a.people) {
      const invite = at(a.id),
        last = at(p.evidence.at(-1)!);
      if (!invite && !p.evidence.some(at)) continue;
      if (!invite || !last || !p.evidence.every(at)) {
        crossed++;
        continue;
      }
      decisions.push([invite, last, p.status, p.pendingGuests]);
    }
  }
  const reviews = [...new Set(result.questions.map((q) => at(q.row)).filter(Boolean))].sort((a, b) => a - b);
  const absent = (a: Fixture['decisions'], b: Fixture['decisions']) =>
    a.filter((d) => !b.some((v) => isDeepStrictEqual(d, v)));
  const missed = absent(key.decisions, decisions);
  const extra = absent(decisions, key.decisions);
  const invitationsMatch = isDeepStrictEqual(key.invitations, invitations);
  const reviewsMatch = isDeepStrictEqual(key.reviews, reviews);
  return {
    name,
    exact: !crossed && !missed.length && !extra.length && invitationsMatch && reviewsMatch,
    invitationsMatch,
    reviewsMatch,
    crossed,
    missed,
    extra,
    invitations,
    reviews,
  };
}

export type ControlBackground = {
  draft: unknown;
  group: string;
  approval: string;
  current?: () => boolean;
};
export async function checkControls(model: Provider, source?: ControlBackground) {
  if (model.name !== 'ollama') throw Error('Use the local model for history controls.');
  const src = source && stageHistory(source.draft, source.group);
  if (src) requireApproval(src, source!.approval);
  const prefix = background(src);
  const group = 'local-controls';
  const checks = [];
  for (const name of controlNames) {
    const draft = build(prefix, controls[name]!);
    const staged = stageHistory(draft, group);
    if (staged.skipped || staged.rows.length !== prefix.length + controls[name]!.rows.length)
      throw Error('Unexpected control size.');
    const result = await analyzeHistory(draft, {
      group,
      approval: staged.review,
      provider: model,
      current: source?.current,
    });
    verifyHistory(draft, result, group);
    const score = scoreControl(name, prefix.length, result);
    const { attempts, failures, spans, input, output } = result.progress;
    checks.push({ ...score, attempts, failures, spans, input, output, traces: result.traces });
  }
  return { background: prefix.length, exact: checks.filter((c) => c.exact).length, checks };
}
