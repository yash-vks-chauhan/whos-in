import { resolveIdentity } from '../../chat.js';
import { digest } from '../../history/windows.js';
import type { Proposal } from '../../interpret.js';
import { detectConflicts, isSharedList } from '../../roster.js';
import type { HistorySource } from './input.js';

export type Extraction = {
  targets: string[];
  uncertain: string[];
  activities: string[];
  updates: Proposal['updates'];
  trace: string;
};

// Every row is owned by one interval. Context rows and rereads cannot vote
// twice. Rebuild in original order, so a cancellation can supersede an earlier
// window even after a restart. All returned changes still need human approval.
export function reconcile(src: HistorySource, broad: Extraction[], focused: Extraction[]) {
  const rows = src.rows,
    pos = src.positions;
  const chat = {
    messages: rows.map((r) => ({
      id: r.id,
      author: r.speaker,
      participantId: r.speaker,
      text: r.text,
      ...(r.parent ? { replyTo: r.parent } : {}),
    })),
  };
  const index = (ref: string) => {
    const n = pos.get(ref);
    if (n === undefined) throw Error('History reference is outside this group.');
    return n;
  };
  const questions = new Map<string, { row: string; speaker: string; reason: string }>();
  const review = (id: string, reason: string) => {
    questions.set(id + ':' + reason, { row: id, speaker: rows[index(id)]!.speaker, reason });
  };
  const seen = new Set<string>();
  const traces = new Set<string>();
  const invitations = new Set<string>();
  const updates = new Map<string, Proposal['updates']>();
  for (const extraction of broad) {
    const target = new Set(extraction.targets);
    if (
      !target.size ||
      target.size !== extraction.targets.length ||
      !extraction.trace ||
      traces.has(extraction.trace)
    )
      throw Error('Duplicate or missing history receipt.');
    traces.add(extraction.trace);
    for (const id of target) {
      index(id);
      if (seen.has(id)) throw Error('Repeated history target.');
      seen.add(id);
    }
    const owned = (id: string) => {
      if (!target.has(id)) throw Error('History context cannot own a decision.');
    };
    for (const r of extraction.uncertain) {
      owned(r);
      review(r, 'incomplete_thread');
    }
    for (const id of extraction.activities) {
      owned(id);
      if (isSharedList(rows[index(id)]!.text)) review(id, 'shared_list');
      else invitations.add(id);
    }
    for (const u of extraction.updates) {
      owned(u.id);
      if (u.activityId) index(u.activityId);
      // A long roster, forwarded announcement or schedule can describe many
      // people. Let the organizer verify any apparent personal commitment.
      if (rows[index(u.id)]!.text.length > 1200) {
        review(u.id, 'long_post');
        continue;
      }
      const entries = updates.get(u.id) ?? [];
      entries.push(u);
      updates.set(u.id, entries);
    }
  }
  if (seen.size !== rows.length) throw Error('Incomplete history coverage.');
  for (const part of focused) {
    const [q, ...answers] = part.targets;
    if (!q || !answers.length || part.targets.some((k, i) => index(k) !== index(q) + i))
      throw Error('Invalid focused excerpt.');
    if (part.trace && traces.has(part.trace)) throw Error('Repeated focused trace.');
    if (part.trace) traces.add(part.trace);
    if (
      !part.trace ||
      part.activities.length !== 1 ||
      part.activities[0] !== q ||
      part.uncertain.length ||
      updates.has(q) ||
      isSharedList(rows[index(q)]!.text)
    ) {
      for (const id of answers) review(id, 'unresolved_reread');
      continue;
    }
    invitations.add(q);
    for (const id of answers) {
      const proposed = part.updates.filter((u) => u.id === id);
      const next = proposed[0],
        prior = updates.get(id) ?? [];
      if (
        invitations.has(id) ||
        proposed.length !== 1 ||
        !next ||
        next.activityId !== q ||
        next.guests ||
        next.status === 'unclear' ||
        prior.some(
          (u) =>
            u.status !== 'unclear' &&
            (u.activityId !== q || u.status !== next.status || u.guests !== next.guests),
        )
      ) {
        review(id, 'conflicting_reread');
        continue;
      }
      updates.set(id, [next]);
    }
  }
  const breaks = new Set(rows.filter((r) => r.gap > 180 || r.gap < 0).map((r) => r.id));
  const proposal: Proposal = {
    activities: rows
      .filter((r) => invitations.has(r.id))
      .map((r) => ({ id: r.id, label: 'Activity ' + r.id })),
    updates: rows.flatMap((r) => updates.get(r.id) ?? []),
  };
  const roster = detectConflicts(chat, resolveIdentity(chat), proposal, breaks);
  for (const q of roster.questions) review(q.messageId, q.reason);
  const activities = roster.activities.map((a) => {
    const people = a.people.map((p) => {
      const last = rows[index(p.evidence.at(-1)!)]!;
      // A backwards timestamp cannot establish which answer came later.
      if (p.evidence.some((k) => rows[index(k)]!.gap < 0)) review(last.id, 'uncertain_order');
      return { speaker: last.speaker, status: p.status, pendingGuests: p.guests, evidence: p.evidence };
    });
    return {
      id: a.id,
      confirmedSpeakers: people.filter((p) => p.status === 'confirmed').length,
      pendingGuests: people.reduce((n, p) => n + p.pendingGuests, 0),
      people,
    };
  });
  const result = {
    version: 1 as const,
    review: src.review,
    platform: src.platform,
    selected: rows.length,
    skipped: src.skipped,
    activities,
    questions: [...questions.values()].sort((a, b) => index(a.row) - index(b.row)),
    traces: [...traces],
  };
  return { ...result, fingerprint: digest(result) };
}
