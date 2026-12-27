import { z } from 'zod';
import { id } from '../../domain/plan.js';
import { references } from '../../domain/evidence.js';
import { matchImport, type MatchOptions } from './match.js';
import { exportChat, type Draft } from './index.js';

// Only the reviewed request object is intended to leave the device. Keep the
// mapping and unresolved names in the separate local review file.
export function buildRequest(
  draft: Draft,
  snapshot: unknown,
  options: MatchOptions & {
    batch: string;
    activities?: Record<string, string>;
    approve: boolean;
  },
) {
  const raw = z.object({ plan: z.unknown() }).safeParse(snapshot);
  const plan = z
    .object({
      id,
      revision: z.int().positive(),
      participants: z.record(id, z.object({ id, name: z.string() })),
      activities: z.record(id, z.unknown()),
    })
    .parse(raw.success ? raw.data.plan : snapshot);
  const batch = z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,36}$/)
    .pipe(id)
    .parse(options.batch);
  const local = matchImport(draft, plan, options);
  if (!options.approve) return { local };
  const senders = new Map(Object.entries(local.mapping.approved).map(([sender, person]) => [person, sender]));
  const planPeople = Object.values(plan.participants).map((p) => ({ name: p.name, sender: senders.get(p.id) }));
  const chat = exportChat(draft, { ...options, planPeople });
  const activities = z.record(id, id).parse(options.activities ?? {});
  if (Object.entries(activities).some(([k, v]) => !local.references[k] || !Object.hasOwn(plan.activities, v)))
    throw Error('Unknown activity mapping');
  const ref = (row: string) => batch + '_' + row;
  const byRow = new Map(draft.messages.map((m) => [m.id, m]));
  const provenance = Object.fromEntries(
    chat.messages.map((m) => {
      const parent = m.replyTo ? local.references[m.replyTo]?.[0] : undefined;
      return [
        m.id,
        references.parse(
          local.references[m.id]!.map((r) => {
            const time = byRow.get(r.row)?.at;
            return {
              ref: ref(r.row),
              batch,
              app: r.platform,
              ...(time ? { time } : {}),
              ...(parent ? { parent: ref(parent.row) } : {}),
            };
          }),
        ),
      ];
    }),
  );
  return {
    local,
    request: {
      planId: plan.id,
      revision: plan.revision,
      reviewed: true,
      chat,
      activities,
      people: local.people,
      provenance,
    },
  };
}
