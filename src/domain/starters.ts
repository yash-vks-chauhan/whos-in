import type { Plan } from './plan.js';
import { activityLabel, inOrder } from './attention.js';
import { mentions } from './wording.js';

/** Example questions for this plan. Each one must get a real answer (tests/questions.test.ts). */
export function starters(plan: Plan) {
  const [first] = inOrder(plan);
  if (!first) return ['Who is coming?', 'What still needs review?'];
  const label = activityLabel(plan, first.id),
    known = Object.fromEntries(Object.values(plan.participants).map((p) => [p.id, p.name]));
  const person = Object.values(plan.participants).find((p) => {
    const row = first.attendance[p.id];
    if (p.host || row?.status !== 'confirmed' || row.disputed || row.reconfirm) return false;
    const found = mentions(`What if ${p.name} skips ${label}?`, known);
    return found.ids?.length === 1 && found.ids[0] === p.id;
  });
  return [
    person ? `What if ${person.name} skips ${label}?` : 'What still needs review?',
    Object.keys(plan.expenses).length ? 'Who owes what?' : 'Who has not replied?',
    `Who is going to ${label}?`,
  ];
}
