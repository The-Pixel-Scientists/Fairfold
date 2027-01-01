// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Interview times. A member adds a run of them; candidates at the interview
// stage choose one on the portal, or a member gives them one.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { peopleMessages, says } from './messages.ts';
import { choice, namedSchema, optionalLine, timestampSchema } from './schemas.ts';

export const slotsInputSchema = z.strictObject({
  stageId: idSchema,
  startsAt: z.iso.datetime(says(peopleMessages.startsAt)),
  minutes: z
    .int(says(peopleMessages.minutes))
    .min(5, says(peopleMessages.minutes))
    .max(480, says(peopleMessages.minutes)),
  /** Minutes between one interview and the next. */
  gap: z
    .int(says(peopleMessages.gap))
    .min(0, says(peopleMessages.gap))
    .max(240, says(peopleMessages.gap)),
  count: z
    .int(says(peopleMessages.slots))
    .min(1, says(peopleMessages.slots))
    .max(40, says(peopleMessages.slots)),
  place: optionalLine(300),
});

export type SlotsInput = z.infer<typeof slotsInputSchema>;

export const slotChangeSchema = z.strictObject({
  startsAt: z.iso.datetime(says(peopleMessages.startsAt)),
  minutes: slotsInputSchema.shape.minutes,
  place: optionalLine(300),
});

export type SlotChange = z.infer<typeof slotChangeSchema>;

export const bookSlotSchema = z.strictObject({
  /** Null to take whoever has it off it. */
  candidateId: idSchema.nullable(),
  tell: z.boolean(),
});

export type BookSlot = z.infer<typeof bookSlotSchema>;

export const slotOutcomeSchema = z.strictObject({
  outcome: choice(['came', 'missed'], peopleMessages.slotOutcome),
});

export type SlotOutcome = z.infer<typeof slotOutcomeSchema>;

export const slotSchema = z.object({
  id: idSchema,
  vacancy: namedSchema,
  stage: namedSchema,
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  place: z.string(),
  candidate: z.object({ id: idSchema, number: z.int(), name: z.string().nullable() }).nullable(),
  outcome: z.enum(['came', 'missed']).nullable(),
  updatedAt: timestampSchema,
});

export type Slot = z.infer<typeof slotSchema>;

export const slotListSchema = z.object({
  timeZone: z.string(),
  slots: z.array(slotSchema),
  /** Candidates at an interview stage with no time at it yet. */
  waiting: z.array(
    z.object({
      id: idSchema,
      number: z.int(),
      name: z.string().nullable(),
      stageId: idSchema,
    }),
  ),
  /** True when there are more times or more candidates waiting than the list holds. */
  truncated: z.boolean().optional(),
});

export type SlotList = z.infer<typeof slotListSchema>;

export const slotQuerySchema = z.strictObject({
  /** One vacancy's, past and to come. Without it, every one to come. */
  vacancy: idSchema.optional(),
});

export type SlotQuery = z.infer<typeof slotQuerySchema>;
