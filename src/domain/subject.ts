// Both the browser preview and the commit path need to identify exactly
// which pending decision would be superseded. The new value may differ.
type Subject =
  | { kind: 'attendance'; person: string; activity: string }
  | { kind: 'task'; task: string }
  | { kind: 'split'; expense: string };
export function sameSubject(a: Subject, b: Subject) {
  if (a.kind === 'attendance')
    return b.kind === 'attendance' && a.person === b.person && a.activity === b.activity;
  if (a.kind === 'task') return b.kind === 'task' && a.task === b.task;
  return b.kind === 'split' && a.expense === b.expense;
}
