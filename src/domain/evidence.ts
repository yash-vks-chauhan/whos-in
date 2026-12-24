import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { id, requireThat, type Plan } from './plan.js';

export const platform = z.enum([
  'whatsapp',
  'telegram',
  'instagram',
  'messenger',
  'paste',
  'screenshot',
  'manual',
]);
export const evidence = z.strictObject({
  ref: id,
  app: platform,
  parent: id.optional(),
  batch: id.optional(),
  time: z.iso.datetime({ offset: true }).optional(),
});
export const references = z.array(evidence).min(1).max(30);
export type Reference = z.infer<typeof evidence>;

// Shared proofs are metadata only. Messages require their own separate opt-in.
export function register(plan: Plan, proof: Reference[]) {
  const refs = proof.map((p) => p.ref);
  requireThat(new Set(refs).size === refs.length, 'duplicate_reference');
  for (const { ref, ...attributes } of proof) {
    const previous = plan.evidence[ref];
    requireThat(!previous || isDeepStrictEqual(previous, attributes), 'source_changed', 409);
    plan.evidence[ref] = attributes;
  }
  for (const ref of refs) {
    const seen = new Set<string>();
    let current: string | undefined = ref;
    while (current) {
      requireThat(!seen.has(current), 'circular_source');
      seen.add(current);
      current = plan.evidence[current]?.parent;
    }
  }
  return refs;
}
