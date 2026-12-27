import { describe, expect, it } from 'vitest';
import {
  addPerson,
  goa,
  makePlan,
  Problem,
  recordAttendance,
  type Plan,
  type Proposal,
  type RSVP,
} from '../src/domain/plan.js';
import {
  decide,
  invalidate,
  openProposal,
  prepare,
  selection,
  simulate,
  simulation,
  type Preview,
} from '../src/domain/proposals.js';
import { createTelemetry } from '../src/telemetry.js';

type Change = Preview['changes'][number];
const at = '2026-12-24T10:00:00Z';
const verified = '2026-12-24T09:59:30Z';
const attendance = (person = 'aman', after: RSVP = 'cancelled', activity = 'fri'): Change => ({
  kind: 'attendance',
  activity,
  person,
  after,
});
const transfer = (after = 'neha'): Change => ({ kind: 'task', task: 'checkin', after });
const room = (shares?: Record<string, number>): Change => ({ kind: 'split', expense: 'room', shares });
const revised = { neha: 200000, priya: 200000, rahul: 200000 };

function fails(work: () => unknown, code: string, status = 422) {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(Problem);
    expect(error).toMatchObject({ code, status });
    return;
  }
  throw Error('Expected rejection: ' + code);
}

function fixture() {
  const plan = goa('trip');
  let serial = 0;
  const preview = (changes: Change[]) => simulate(plan, { revision: plan.revision, changes });
  const request = (changes: Change[], select: number[], sources = ['e1']) =>
    prepare(
      plan,
      {
        revision: plan.revision,
        changes,
        select,
        sources,
        reason: 'Travel plans changed',
      },
      () => 'proposal-' + ++serial,
    ).map((p) => plan.proposals.find((stored) => stored.id === p.id)!);
  const vote = (p: Proposal, actor: string, accept = true, amount?: number, proof?: string) =>
    decide(plan, p.id, p.version, actor, accept, at, amount, proof);
  return { plan, preview, request, vote };
}

it('a reply that changes nobody’s share leaves an open cost request alone', () => {
  const { plan, request, vote } = fixture();
  addPerson(plan, { id: 'zed', name: 'Zed' });
  const [cost] = request([{ kind: 'split', expense: 'room', newTotal: 640000 }], [0]);
  const [reply] = request([attendance('zed')], [0]);
  vote(reply!, 'zed');
  expect([reply!.state, cost!.state]).toEqual(['applied', 'pending']);
  expect(plan.activities.fri!.rosterVersion).toBe(1);
});

it('whoever has not answered yet keeps the share that they agreed to', () => {
  const { plan, preview } = fixture();
  delete plan.activities.fri!.attendance.neha;
  const cost = preview([attendance()]).items.find((i) => i.item.kind === 'split')!;
  expect(cost.item).toMatchObject({ after: revised });
});

describe('Goa what-if preview', () => {
  it('separates one hotel night, a task and increased costs without changing the original plan', () => {
    const { plan, preview } = fixture();
    const before = structuredClone(plan);
    const result = preview([attendance(), transfer()]);
    expect(result.warnings).toEqual([]);
    expect(result.items).toMatchObject([
      {
        index: 0,
        dependsOn: [],
        item: {
          kind: 'attendance',
          activity: 'fri',
          person: 'aman',
          before: 'confirmed',
          after: 'cancelled',
          required: ['aman'],
          rosterVersion: 1,
        },
      },
      {
        index: 1,
        dependsOn: [],
        item: {
          kind: 'task',
          activity: 'fri',
          task: 'checkin',
          before: 'aman',
          after: 'neha',
          required: ['neha'],
          taskVersion: 1,
        },
      },
      {
        index: 2,
        dependsOn: [0],
        item: {
          kind: 'split',
          activity: 'fri',
          expense: 'room',
          expenseVersion: 1,
          total: 600000,
          currency: 'INR',
          before: before.expenses.room!.shares,
          after: revised,
          required: ['neha', 'priya', 'rahul'],
        },
      },
    ]);
    expect(plan).toEqual(before);
    expect(preview([attendance()]).warnings).toEqual([
      'Aman is responsible for Check-in. Choose a new owner if needed.',
    ]);
  });

  it('records simulation, cost calculation and approval routing in the offline SDK', async () => {
    const { plan } = fixture();
    const trace = createTelemetry();
    try {
      await trace.run(async () => simulate(plan, { revision: 1, changes: [attendance()] }, trace));
    } finally {
      const summary = await trace.finish();
      expect(summary.mode).toBe('local');
      expect(summary.spans.filter((s) => s.op === 'gen_ai.execute_tool').map((s) => s.name)).toEqual([
        'execute_tool simulate_change',
        'execute_tool calculate_expenses',
        'execute_tool request_approval',
      ]);
    }
  });

  it('excludes tentative participants and does not redistribute an empty roster', () => {
    const { plan, preview } = fixture();
    expect(preview([attendance('aman', 'tentative')]).items[1]!.item).toMatchObject({ after: revised });
    const result = preview(Object.keys(plan.participants).map((person) => attendance(person)));
    expect(result.items).toHaveLength(4);
    expect(result.items.every((x) => x.item.kind === 'attendance')).toBe(true);
    expect(result.warnings.join(' ')).toContain('Nobody is left to share Friday hotel.');
    expect(plan.expenses.room!.shares.aman).toBe(150000);
  });

  it('never replaces custom shares with an equal split on its own', () => {
    const { plan, preview } = fixture();
    plan.expenses.room!.shares = { aman: 100000, neha: 100000, priya: 100000, rahul: 300000 };
    const result = preview([attendance()]);
    expect(result.items.map((x) => x.item.kind)).toEqual(['attendance']);
    expect(result.warnings).toContain('Friday hotel has custom shares. Choose the new shares yourself.');
    // Asking for an equal split is still possible, and so are new custom shares.
    expect(preview([attendance(), room()]).items[1]!.item).toMatchObject({ after: revised });
  });

  it('splits again only among people who already share the bill or join now', () => {
    const { plan, preview } = fixture();
    addPerson(plan, { id: 'zoya', name: 'Zoya' });
    recordAttendance(plan, 'fri', 'zoya', 'confirmed', 'zoya', []);
    const result = preview([attendance()]);
    expect(result.items[1]!.item).toMatchObject({ after: revised });
    expect(result.warnings).toContain(
      'Zoya is going but has no share of Friday hotel. Split it equally to include everyone.',
    );
    addPerson(plan, { id: 'sam', name: 'Sam' });
    expect(Object.keys((preview([attendance('sam', 'confirmed')]).items[1]!.item.after as object))).toEqual([
      'aman',
      'neha',
      'priya',
      'rahul',
      'sam',
    ]);
  });

  it('keeps people in the split while they still have to confirm a changed date', () => {
    const { plan, preview } = fixture();
    for (const row of Object.values(plan.activities.fri!.attendance))
      Object.assign(row, { status: 'tentative', reconfirm: true });
    recordAttendance(plan, 'fri', 'priya', 'confirmed', 'priya', []);
    plan.activities.fri!.attendance.aman!.actor = 'aman';
    const result = preview([attendance()]);
    // Aman never said maybe. His yes is older than the new date.
    expect(result.warnings).toContain(
      'Aman said yes before Friday hotel changed. Check with Aman before you change that.',
    );
    expect(result.items[1]!.item).toMatchObject({ after: revised });
    expect(result.warnings).toContain(
      'Neha and Rahul have not confirmed Friday hotel yet. The new split of Friday hotel still counts them.',
    );
  });

  it('says whom an equal split on request changes', () => {
    const { plan, preview } = fixture();
    plan.expenses.room!.shares = { aman: 300000, neha: 100000, priya: 100000, rahul: 100000 };
    plan.activities.fri!.attendance.neha = { status: 'tentative', actor: 'neha', sources: [] };
    expect(preview([{ kind: 'split', expense: 'room', newTotal: 640000 }]).warnings).toEqual([
      'Friday hotel had custom shares. This split makes them equal.',
      'Neha has not said yes to Friday hotel, so this split leaves Neha out.',
    ]);
    // Whoever drops out in the same request is left out on purpose.
    plan.activities.fri!.attendance.neha = { status: 'confirmed', actor: 'organizer', sources: [] };
    const drops = [attendance('neha'), { kind: 'split' as const, expense: 'room', newTotal: 640000 }];
    expect(preview(drops).warnings).toEqual(['Friday hotel had custom shares. This split makes them equal.']);
  });

  it('returns no proposal for unchanged contributions and identifies only real increases on a custom split', () => {
    const { preview, plan } = fixture();
    expect(preview([room()]).items).toEqual([]);
    expect(preview([room({ ...plan.expenses.room!.shares })]).items).toEqual([]);
    const after = { aman: 100000, neha: 150000, priya: 160000, rahul: 190000 };
    expect(preview([room(after)]).items[0]!.item).toMatchObject({ required: ['priya', 'rahul'], after });
  });

  it('rejects stale revisions, duplicates, invalid targets, no-op attendance and malformed shares', () => {
    const { plan, preview } = fixture();
    const saved = structuredClone(plan);
    fails(() => simulate(plan, { revision: 2, changes: [attendance()] }), 'refresh_preview', 409);
    fails(() => preview([attendance(), attendance('aman', 'tentative')]), 'duplicate_change');
    fails(() => preview([transfer(), transfer('priya')]), 'duplicate_change');
    fails(() => preview([room(), room()]), 'duplicate_change');
    fails(() => preview([attendance('other')]), 'unknown_attendance');
    fails(() => preview([attendance('aman', 'confirmed')]), 'unchanged_attendance');
    fails(() => preview([transfer('aman')]), 'invalid_task');
    fails(() => preview([transfer('other')]), 'invalid_task');
    fails(() => preview([{ kind: 'split', expense: 'absent' }]), 'unknown_or_existing_expense');
    fails(() => preview([room({ other: 600000 })]), 'unknown_contributor');
    expect(() => preview([room({ aman: 599999 })])).toThrow();
    expect(plan).toEqual(saved);
  });

  it('rejects invalid requests at the schema boundary', () => {
    for (const input of [
      { revision: 1, changes: [] },
      { revision: 0, changes: [attendance()] },
      { revision: 1, changes: [attendance('constructor')] },
      { revision: 1, changes: [room({ aman: 1.5 })] },
      { revision: 1, changes: [{ ...transfer(), required: [] }] },
    ])
      expect(simulation.safeParse(input).success).toBe(false);
    const base = { revision: 1, changes: [transfer()], reason: 'Please help' };
    for (const select of [[], [-1], [0.3]])
      expect(selection.safeParse({ ...base, select }).success).toBe(false);
    expect(selection.parse({ ...base, select: [0] }).sources).toEqual([]);
  });
});

describe('approval and application', () => {
  it('applies a selected task independently, only after its incoming owner accepts', () => {
    const { plan, request, vote } = fixture();
    const prior = structuredClone(plan);
    const [task] = request([attendance(), transfer()], [1]);
    expect(task).toMatchObject({ state: 'pending', version: 1, dependencies: [], votes: [] });
    expect(plan.tasks).toEqual(prior.tasks);
    for (const actor of ['aman', 'organizer', 'priya']) fails(() => vote(task!, actor), 'wrong_person', 403);
    expect(vote(task!, 'neha')).toBe('applied');
    expect(plan.tasks.checkin).toMatchObject({ owner: 'neha', version: 2, sources: ['e1'] });
    expect(plan.activities).toEqual(prior.activities);
    expect(plan.expenses).toEqual(prior.expenses);
    expect(plan.payments).toEqual(prior.payments);
    fails(() => vote(task!, 'neha'), 'proposal_closed', 409);
    expect(task!.votes).toHaveLength(1);
  });

  it.each(['aman', 'organizer'])(
    'lets %s apply one RSVP while preserving prior evidence and unrelated bookings',
    (actor) => {
      const { plan, request, vote } = fixture();
      plan.activities.fri!.attendance.aman!.sources = ['old'];
      const prior = structuredClone(plan);
      const [seat] = request([attendance()], [0], ['old', 'new']);
      fails(() => vote(seat!, 'rahul'), 'wrong_person', 403);
      expect(vote(seat!, actor)).toBe('applied');
      expect(plan.activities.fri!.attendance.aman).toEqual({
        actor,
        status: 'cancelled',
        sources: ['old', 'new'],
      });
      expect(plan.activities.fri!.rosterVersion).toBe(2);
      expect(plan.activities.sat).toEqual(prior.activities.sat);
      expect(plan.activities.ride).toEqual(prior.activities.ride);
      expect(plan.expenses).toEqual(prior.expenses);
      expect(plan.tasks).toEqual(prior.tasks);
    },
  );

  it('requires attendance first, then verified approval of the exact amount by every affected contributor', () => {
    const { plan, request, vote } = fixture();
    const before = structuredClone(plan);
    const [seat, cost] = request([attendance()], [0, 1]) as [Proposal, Proposal];
    expect(cost.dependencies).toEqual([seat.id]);
    fails(() => vote(cost, 'priya', true, 200000, verified), 'waiting_for_attendance', 409);
    expect(vote(seat, 'aman')).toBe('applied');
    fails(() => vote(cost, 'organizer', true, 200000, verified), 'wrong_person', 403);
    fails(() => vote(cost, 'aman', true, 200000, verified), 'wrong_person', 403);
    fails(() => vote(cost, 'priya', true, 150000, verified), 'changed_amount', 409);
    fails(() => vote(cost, 'priya', true, 200000), 'verification_required', 403);
    fails(() => vote(cost, 'priya', false, 200000), 'verification_required', 403);
    expect(cost.votes).toEqual([]);
    expect(vote(cost, 'neha', true, 200000, verified)).toBe('pending');
    fails(() => vote(cost, 'neha', false, 200000, verified), 'already_decided', 409);
    expect(vote(cost, 'priya', true, 200000, verified)).toBe('pending');
    expect(cost.votes[0]).toEqual({
      person: 'neha',
      accept: true,
      at,
      amount: 200000,
      verification: 'simulated',
      verifiedAt: verified,
    });
    expect(plan.expenses.room).toEqual(before.expenses.room);
    expect(vote(cost, 'rahul', true, 200000, verified)).toBe('applied');
    expect(cost.votes).toHaveLength(3);
    expect(plan.expenses.room).toMatchObject({ shares: revised, version: 2, sources: ['e1'] });
    expect(plan.expenses.taxi).toEqual(before.expenses.taxi);
    expect(plan.payments).toEqual(before.payments);
    fails(() => vote(cost, 'rahul', true, 200000, verified), 'proposal_closed', 409);
  });

  it('keeps agreed shares after a refusal without rolling back a confirmed departure', () => {
    const { plan, request, vote } = fixture();
    const prior = structuredClone(plan);
    const [seat, cost] = request([attendance()], [0, 1]) as [Proposal, Proposal];
    vote(seat, 'organizer');
    vote(cost, 'rahul', true, 200000, verified);
    expect(vote(cost, 'priya', false, 200000, verified)).toBe('declined');
    fails(() => vote(cost, 'neha', true, 200000, verified), 'proposal_closed', 409);
    expect(plan.expenses).toEqual(prior.expenses);
    expect(plan.activities.fri!.attendance.aman!.status).toBe('cancelled');
  });

  it('invalidates only dependent costs on refusal and leaves other groups actionable', () => {
    const { plan, request, vote } = fixture();
    const pending = request(
      [attendance(), attendance('priya', 'cancelled', 'ride'), transfer()],
      [0, 1, 2, 3, 4],
    );
    const [night, ride, task, roomCost, cabCost] = pending as [
      Proposal,
      Proposal,
      Proposal,
      Proposal,
      Proposal,
    ];
    expect(roomCost.dependencies).toEqual([night.id]);
    expect(cabCost.dependencies).toEqual([ride.id]);
    expect(vote(night, 'aman', false)).toBe('declined');
    expect(roomCost.state).toBe('stale');
    expect(cabCost.state).toBe('pending');
    expect(vote(task, 'neha')).toBe('applied');
    expect(vote(ride, 'priya')).toBe('applied');
    for (const person of ['aman', 'neha', 'rahul']) vote(cabCost, person, true, 40000, verified);
    expect(plan.expenses.taxi!.version).toBe(2);
    expect(plan.expenses.room!.version).toBe(1);
  });

  it('allows two changes for one night in either voting order and waits for both approvals', () => {
    const { request, vote } = fixture();
    const [a, b, cost] = request([attendance(), attendance('neha')], [0, 1, 2]) as [
      Proposal,
      Proposal,
      Proposal,
    ];
    expect(cost.dependencies).toEqual([a.id, b.id]);
    vote(b, 'neha');
    fails(() => vote(cost, 'priya', true, 300000, verified), 'waiting_for_attendance', 409);
    vote(a, 'aman');
    expect(vote(cost, 'priya', true, 300000, verified)).toBe('pending');
    expect(vote(cost, 'rahul', true, 300000, verified)).toBe('applied');
  });

  it('creates an expense only after each new share has been approved', () => {
    const { plan, request, vote } = fixture();
    plan.demo = false;
    const [ticket] = request(
      [
        {
          kind: 'split',
          expense: 'ticket',
          create: {
            activity: 'sat',
            title: 'Tickets',
            payer: 'neha',
            currency: 'INR',
            total: 101,
          },
        },
      ],
      [0],
    );
    expect(ticket!.item).toMatchObject({
      before: {},
      expenseVersion: 0,
      required: ['aman', 'neha', 'priya', 'rahul'],
    });
    for (const person of ['neha', 'priya', 'rahul'])
      expect(vote(ticket!, person, true, 25, verified)).toBe('pending');
    expect(plan.expenses.ticket).toBeUndefined();
    expect(vote(ticket!, 'aman', true, 26, verified)).toBe('applied');
    expect(ticket!.votes[0]!.verification).toBe('email');
    expect(plan.expenses.ticket).toMatchObject({
      version: 1,
      title: 'Tickets',
      total: 101,
      shares: { aman: 26, neha: 25, priya: 25, rahul: 25 },
    });
  });
});

describe('proposal versions and review', () => {
  it('validates all selections before superseding any earlier request', () => {
    const { plan, request } = fixture();
    request([transfer()], [0]);
    const before = structuredClone(plan);
    fails(() => request([transfer('priya'), attendance()], [0, 2]), 'include_attendance_changes', 409);
    fails(() => request([attendance()], [0, 0]), 'invalid_selection');
    fails(() => request([attendance()], [2]), 'invalid_selection');
    expect(plan).toEqual(before);
  });

  it('keeps costs and approvals separate from mutable input, previews and response copies', () => {
    const { plan, preview } = fixture();
    const after = { ...revised };
    const change = room(after);
    const item = preview([change]).items[0]!.item;
    if (item.kind !== 'split') throw Error('Expected room change');
    item.before.aman = 0;
    item.after.priya = 1;
    expect(plan.expenses.room!.shares.aman).toBe(150000);
    expect(after).toEqual(revised);
    const sources = ['original'];
    const [copy] = prepare(
      plan,
      { changes: [change], revision: 1, select: [0], reason: 'New split', sources },
      () => 'proposal',
    );
    if (copy?.item.kind !== 'split') throw Error('Expected split proposal');
    sources.push('new');
    copy.sources.push('edited');
    copy.item.required.length = 0;
    copy.item.after.rahul = 5;
    after.neha = 1;
    expect(plan.proposals[0]).toMatchObject({
      item: { required: ['neha', 'priya', 'rahul'], after: revised },
      sources: ['original'],
    });
  });

  it('replaces a pending split without carrying over a previous approval or version', () => {
    const { plan, request, vote } = fixture();
    const [first] = request([room(revised)], [0]);
    vote(first!, 'neha', true, 200000, verified);
    const [next] = request([room({ priya: 180000, neha: 200000, rahul: 220000 })], [0]);
    expect(first).toMatchObject({ state: 'stale', version: 1 });
    expect(next).toMatchObject({ state: 'pending', version: 2, votes: [] });
    fails(() => vote(first!, 'rahul', true, 200000, verified), 'proposal_closed', 409);
    fails(() => openProposal(plan, next!.id, 1, 'priya', 180000), 'proposal_closed', 409);
    expect(vote(next!, 'priya', true, 180000, verified)).toBe('pending');
    expect(vote(next!, 'rahul', true, 220000, verified)).toBe('pending');
    expect(vote(next!, 'neha', true, 200000, verified)).toBe('applied');
  });

  it('closes a dependent split if the pending attendance request is replaced', () => {
    const { request } = fixture();
    const [seat, cost] = request([attendance()], [0, 1]);
    const [replacement] = request([attendance('aman', 'tentative')], [0]);
    expect(seat!.state).toBe('stale');
    expect(cost!.state).toBe('stale');
    expect(replacement).toMatchObject({ state: 'pending', version: 2 });
  });

  it.each([
    ['expense', (p: Plan) => p.expenses.room!.version++],
    ['activity', (p: Plan) => p.activities.fri!.version++],
    ['roster', (p: Plan) => recordAttendance(p, 'fri', 'neha', 'tentative', 'organizer', [])],
  ] as const)('rechecks a changed %s immediately before the last vote', (_, change) => {
    const { plan, request, vote } = fixture();
    const [cost] = request([room(revised)], [0]);
    vote(cost!, 'neha', true, 200000, verified);
    vote(cost!, 'rahul', true, 200000, verified);
    change(plan);
    fails(() => vote(cost!, 'priya', true, 200000, verified), 'proposal_closed', 409);
    expect(cost!.state).toBe('stale');
    expect(cost!.votes).toHaveLength(2);
    expect(plan.expenses.room!.shares.aman).toBe(150000);
  });

  it('rejects task approvals after a competing reassignment while preserving independent items', () => {
    const { plan, request, vote } = fixture();
    const [task, seat] = request([transfer(), attendance()], [0, 1]);
    plan.tasks.checkin!.owner = 'priya';
    plan.tasks.checkin!.version++;
    fails(() => vote(task!, 'neha'), 'proposal_closed', 409);
    expect(task!.state).toBe('stale');
    expect(plan.tasks.checkin!.owner).toBe('priya');
    expect(vote(seat!, 'organizer')).toBe('applied');
  });

  it('holds a disputed RSVP for review and blocks dependent previews until the organizer resolves it', () => {
    const { plan, request, preview } = fixture();
    const [seat, charge] = request([attendance()], [0, 1]);
    fails(() => recordAttendance(plan, 'fri', 'aman', 'cancelled', 'neha', []), 'wrong_person', 403);
    recordAttendance(plan, 'fri', 'aman', 'cancelled', 'aman', ['message']);
    expect(plan.activities.fri!.attendance.aman).toMatchObject({
      status: 'confirmed',
      disputed: 'cancelled',
    });
    invalidate(plan);
    expect([seat!.state, charge!.state]).toEqual(['stale', 'stale']);
    fails(() => preview([room()]), 'resolve_attendance_first', 409);
    fails(() => preview([attendance('neha')]), 'resolve_attendance_first', 409);
    fails(() => recordAttendance(plan, 'fri', 'aman', 'cancelled', 'aman', [], true), 'review_required');
    recordAttendance(plan, 'fri', 'aman', 'cancelled', 'organizer', ['message', 'review'], true);
    // The organizer accepted Aman's own answer, so it stays Aman's to change.
    expect(plan.activities.fri!.attendance.aman).toEqual({
      actor: 'aman',
      status: 'cancelled',
      sources: ['message', 'review'],
    });
    expect(preview([room()]).items[0]!.item.after).toEqual(revised);
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'aman', []);
    expect(plan.activities.fri!.attendance.aman).toMatchObject({ actor: 'aman', status: 'confirmed' });
    expect(plan.activities.fri!.attendance.aman!.disputed).toBeUndefined();
  });

  it('keeps a dispute open through organizer replies until one explicitly resolves it', () => {
    const { plan } = fixture();
    recordAttendance(plan, 'fri', 'aman', 'cancelled', 'aman', ['disagreement']);
    const before = structuredClone(plan);
    for (const status of ['confirmed', 'cancelled', 'tentative'] as const) {
      fails(
        () => recordAttendance(plan, 'fri', 'aman', status, 'organizer', ['followup']),
        'resolve_attendance_first',
        409,
      );
      expect(plan).toEqual(before);
    }
    fails(() => recordAttendance(plan, 'fri', 'aman', 'confirmed', 'aman', [], true), 'review_required');
    expect(plan).toEqual(before);
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'organizer', ['review'], true);
    expect(plan.activities.fri!.attendance.aman).toEqual({
      actor: 'organizer',
      status: 'confirmed',
      sources: ['disagreement', 'review'],
    });
    expect(plan.activities.fri!.rosterVersion).toBe(before.activities.fri!.rosterVersion + 1);
  });

  it('lets people correct their own answer and closes the conflict once both records agree', () => {
    const { plan } = fixture();
    recordAttendance(plan, 'fri', 'aman', 'cancelled', 'aman', []);
    const row = () => plan.activities.fri!.attendance.aman;
    recordAttendance(plan, 'fri', 'aman', 'tentative', 'aman', []);
    expect(row()).toMatchObject({ status: 'confirmed', actor: 'organizer', disputed: 'tentative' });
    // A mistaken tap must not need the organizer.
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'aman', []);
    expect(row()).toEqual({ status: 'confirmed', actor: 'aman', sources: [] });

    // The other way round: the organizer's note contradicts what Aman said.
    recordAttendance(plan, 'fri', 'aman', 'cancelled', 'aman', []);
    expect(row()).toEqual({ status: 'cancelled', actor: 'aman', sources: [] });
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'organizer', ['call']);
    expect(row()).toMatchObject({ status: 'cancelled', actor: 'aman', disputed: 'confirmed' });
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'aman', []);
    expect(row()).toEqual({ status: 'confirmed', actor: 'aman', sources: ['call'] });
  });

  it('keeps an answer the person gave when the organizer records the same one', () => {
    const { plan } = fixture();
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'aman', []);
    recordAttendance(plan, 'fri', 'aman', 'confirmed', 'organizer', ['chat']);
    expect(plan.activities.fri!.attendance.aman).toEqual({ status: 'confirmed', actor: 'aman', sources: ['chat'] });
  });

  it('does not let a reply that cannot change a split cancel approvals already given', () => {
    const { plan, request, vote } = fixture();
    addPerson(plan, { id: 'zoya', name: 'Zoya' });
    const [seat, charge] = request([attendance()], [0, 1]) as [Proposal, Proposal];
    expect(vote(seat, 'aman')).toBe('applied');
    expect(vote(charge, 'neha', true, 200000, verified)).toBe('pending');
    for (const status of ['tentative', 'cancelled'] as const)
      recordAttendance(plan, 'fri', 'zoya', status, 'zoya', []);
    invalidate(plan);
    expect(charge.state).toBe('pending');
    // Someone who joins or leaves the bill does change it.
    recordAttendance(plan, 'fri', 'zoya', 'confirmed', 'zoya', []);
    invalidate(plan);
    expect(charge.state).toBe('stale');
  });

  it('asks before an organizer replaces the person’s own answer through a proposal', () => {
    const { plan, request } = fixture();
    recordAttendance(plan, 'sat', 'neha', 'confirmed', 'neha', []);
    recordAttendance(plan, 'sat', 'neha', 'cancelled', 'neha', []);
    const [seat] = request([attendance('neha', 'confirmed', 'sat')], [0]) as [Proposal];
    fails(() => decide(plan, seat.id, seat.version, 'organizer', true, at), 'review_direct_reply', 409);
    expect(seat).toMatchObject({ state: 'pending', votes: [] });
    expect(plan.activities.sat!.attendance.neha!.status).toBe('cancelled');
    expect(decide(plan, seat.id, seat.version, 'organizer', true, at, undefined, undefined, true)).toBe('applied');
    expect(plan.activities.sat!.attendance.neha).toMatchObject({ status: 'confirmed', actor: 'organizer' });
  });
});

describe('guest accounting', () => {
  it('accepts a guest listed before the host, disallows unknown and nested hosts, and preserves distinct IDs', () => {
    const plan = makePlan('outing', {
      title: 'Hike',
      participants: [
        { id: 'friend', name: 'Sam', host: 'member' },
        { id: 'member', name: 'Sam' },
      ],
    });
    expect(Object.keys(plan.participants).sort()).toEqual(['friend', 'member']);
    fails(() => addPerson(plan, { id: 'new', name: 'Lee', host: 'missing' }), 'unknown_host');
    fails(() => addPerson(plan, { id: 'new', name: 'Lee', host: 'friend' }), 'unknown_host');
    fails(() => addPerson(plan, { id: 'friend', name: 'Different' }), 'duplicate_or_full');
  });

  it('requires explicit guest shares and leaves existing charges intact until reviewed and approved', () => {
    const { plan, preview, request, vote } = fixture();
    addPerson(plan, { id: 'guest', name: 'Guest', host: 'neha' });
    const arriving = attendance('guest', 'confirmed');
    const automatic = preview([arriving]);
    expect(automatic.warnings).toEqual(['A guest is going. Choose the shares for Friday hotel yourself.']);
    expect(automatic.items).toHaveLength(1);
    fails(() => preview([arriving, room()]), 'guest_shares_require_review');
    const proposed = { aman: 120000, neha: 240000, guest: 0, priya: 120000, rahul: 120000 };
    const [arrival, charge] = request([arriving, room(proposed)], [0, 1]) as [Proposal, Proposal];
    expect(charge.item.required).toEqual(['neha']);
    expect(vote(arrival, 'organizer')).toBe('applied');
    expect(plan.expenses.room!.version).toBe(1);
    fails(() => vote(charge, 'guest', true, 0, verified), 'wrong_person', 403);
    expect(vote(charge, 'neha', true, 240000, verified)).toBe('applied');
    expect(plan.expenses.room!.shares).toEqual(proposed);
  });
});
