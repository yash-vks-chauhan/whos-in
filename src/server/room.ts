import { goa, requireThat } from '../domain/plan.js';
import { simulate } from '../domain/proposals.js';
import type { Roster } from '../roster.js';
import type { Telemetry } from '../telemetry.js';

// Explicit mapping for the fixed, fictional hotel conversation only.
// The previous agreement is always INR 6,000. Enter a new quote in rupees.
export function roomPreview(roster: Roster, rupees = 6000, telemetry?: Telemetry) {
  requireThat(Number.isSafeInteger(rupees) && rupees >= 1 && rupees <= 1000000, 'invalid_quote', 400);
  const find = (id: string) =>
    roster.activities.find((a) => a.id === id)?.people.find((p) => p.name === 'Aman');
  const friday = find('q1');
  requireThat(
    !roster.questions.length &&
      friday?.status === 'cancelled' &&
      friday.evidence.includes('r3') &&
      find('q2')?.status === 'confirmed',
    'review_hotel_evidence',
    409,
  );
  const plan = goa('fictional');
  const result = simulate(
    plan,
    {
      revision: 1,
      changes: [
        { kind: 'attendance', activity: 'fri', person: 'aman', after: friday.status },
        { kind: 'split', expense: 'room', newTotal: rupees * 100 },
      ],
    },
    telemetry,
  );
  const charge = result.items.find((row) => row.item.kind === 'split')?.item;
  requireThat(charge?.kind === 'split', 'review_hotel_quote', 409);
  return {
    currency: 'INR',
    unit: 'paise',
    evidence: friday.evidence,
    before: charge.before,
    proposed: charge.after,
    total: charge.total,
    attendanceConfirmation: 'aman',
    expenseApprovals: charge.required,
    warnings: result.warnings,
    applied: false,
  };
}
