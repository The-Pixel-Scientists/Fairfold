// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records taken out on a phone and what is sent back (ADR 0080). A tool
// offers its records through a FieldSource (src/server/source.ts), which
// describes each as a short form: a list of fields and their answers as they
// stand. The phone draws that form and nothing else, so a tool adds its own
// without the phone knowing the tool.
//
// An answer is text, or for `additions` a list of lines to add. A date is
// `YYYY-MM-DD` and a choice is one of its options' values. Empty text means
// no answer. Photos are files, each tied to a field or to the record.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { fieldMessages } from './messages.ts';
import { cursorSchema, dateSchema, line, paragraphs, timestampSchema, unique } from './schemas.ts';

export const MAX_ANSWER = 10_000;
export const MAX_ADDITIONS = 50;
export const MAX_ADDITION = 300;
export const MAX_FIELDS = 200;
/** The most photos one send may carry. */
export const MAX_PHOTOS = 20;
export const MAX_CAPTION = 200;
export const PAGE_SIZE = 50;

/** A record's kind: the tool's module id and its own word for the record, such as `assure.visit`. */
export const kindSchema = z
  .string()
  .max(80)
  .regex(/^[a-z]+\.[a-z_]+$/);

/**
 * A field's id: the tool's own word for it. It never starts with a word that
 * names a tenant or a person acting, since those come from the session.
 */
export const fieldIdSchema = z
  .string()
  .regex(/^(?!tenant|actor|user|created|updated)[a-zA-Z0-9_.-]{1,80}$/);

/** `additions` only ever adds lines to the record, and `photos` only ever adds photos, so neither can clash. */
export const fieldKinds = ['line', 'paragraphs', 'date', 'choice', 'additions', 'photos'] as const;

export type FieldKind = (typeof fieldKinds)[number];

export const fieldDefinitionSchema = z.strictObject({
  id: fieldIdSchema,
  label: z.string(),
  help: z.string(),
  kind: z.enum(fieldKinds),
  required: z.boolean(),
  /** The most characters an answer, or one added line, may have. */
  maxLength: z.int().min(1).max(MAX_ANSWER),
  options: z.array(z.strictObject({ value: z.string(), label: z.string() })),
  /** Asked only while another question, a choice, has this answer. Left out, it is always asked. */
  askedWhen: z.strictObject({ fieldId: fieldIdSchema, value: z.string() }).optional(),
  /** A `date` that has come: when it is asked, the phone wants a day no later than today. */
  past: z.literal(true).optional(),
});

export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;

/** An answer as the record holds it. */
export const fieldAnswerSchema = z.union([z.string(), z.array(z.string())]);

export type FieldAnswer = z.infer<typeof fieldAnswerSchema>;

const answersSchema = z.record(fieldIdSchema, fieldAnswerSchema);

export type FieldAnswers = z.infer<typeof answersSchema>;

const answerInputSchema = z.union([
  paragraphs(MAX_ANSWER),
  z.array(line(MAX_ADDITION, fieldMessages.addition)).max(MAX_ADDITIONS),
]);

const answersInputSchema = z
  .record(fieldIdSchema, answerInputSchema)
  .refine((answers) => Object.keys(answers).length <= MAX_FIELDS);

/** A record a member may take out. */
export const workItemSchema = z.strictObject({
  kind: kindSchema,
  /** What the tool calls this kind of record, such as "Monitoring visit". */
  kindLabel: z.string(),
  recordId: idSchema,
  title: z.string(),
  detail: z.string(),
  /** The day it is planned for, or null. */
  on: dateSchema.nullable(),
  /** The member's own phones that hold it now. */
  phones: z.array(z.string()),
});

export type WorkItem = z.infer<typeof workItemSchema>;

export const workListSchema = z.strictObject({ items: z.array(workItemSchema) });

export const takeOutInputSchema = z.strictObject({
  deviceId: idSchema,
  kind: kindSchema,
  recordId: idSchema,
});

export type TakeOutInput = z.infer<typeof takeOutInputSchema>;

/** Everything a phone holds about one record. */
export const packetSchema = z.strictObject({
  id: idSchema,
  kind: kindSchema,
  kindLabel: z.string(),
  recordId: idSchema,
  title: z.string(),
  detail: z.string(),
  on: dateSchema.nullable(),
  /** The lines of the record worth having at hand, read only. */
  about: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  fields: z.array(fieldDefinitionSchema),
  answers: answersSchema,
  /** How many photos the record has room for; 0 where photos are off. */
  photoRoom: z.int().min(0).max(MAX_PHOTOS),
  takenOutAt: timestampSchema,
  expiresAt: timestampSchema,
});

export type Packet = z.infer<typeof packetSchema>;

/**
 * What a phone sends back, once for each packet: the answers its member
 * changed and no others, and the photos already uploaded. `sendId` is the
 * phone's own id for this exact content, so a repeat after a lost reply is
 * told from a second version.
 */
export const sendInputSchema = z.strictObject({
  sendId: idSchema,
  capturedAt: timestampSchema,
  answers: answersInputSchema,
  photos: z
    .array(
      z.strictObject({
        fileId: idSchema,
        fieldId: fieldIdSchema.nullable(),
        caption: line(MAX_CAPTION, fieldMessages.addition),
      }),
    )
    .max(MAX_PHOTOS)
    .refine(...unique((photo: { fileId: string }) => photo.fileId)),
});

export type SendInput = z.infer<typeof sendInputSchema>;

/**
 * `applied`: everything is on the record. `waiting`: answers clash and a
 * person has to choose. `discarded`: the phone's answers were not wanted.
 */
export const submissionStatuses = ['applied', 'waiting', 'discarded'] as const;

export type SubmissionStatus = (typeof submissionStatuses)[number];

/** A member, with a null name where their record holds none. */
export const memberSchema = z.strictObject({ membershipId: idSchema, name: z.string().nullable() });

export const submissionSummarySchema = z.strictObject({
  id: idSchema,
  kind: kindSchema,
  kindLabel: z.string(),
  /** The record's name as it reads now, or null when the member may not read it. */
  title: z.string().nullable(),
  /** The record's page in the console, or null when the member may not open it. */
  path: z.string().nullable(),
  status: z.enum(submissionStatuses),
  sentBy: memberSchema,
  phone: z.string(),
  capturedAt: timestampSchema,
  receivedAt: timestampSchema,
  settledAt: timestampSchema.nullable(),
  changedCount: z.int().min(0),
  clashCount: z.int().min(0),
  photoCount: z.int().min(0),
});

export type SubmissionSummary = z.infer<typeof submissionSummarySchema>;

export const submissionPageSchema = z.strictObject({
  submissions: z.array(submissionSummarySchema),
  /** The kinds of record the member may see sends of, to narrow the list by. */
  kinds: z.array(z.strictObject({ kind: kindSchema, label: z.string() })),
  nextCursor: cursorSchema.nullable(),
});

export type SubmissionPage = z.infer<typeof submissionPageSchema>;

export const submissionQuerySchema = z.strictObject({
  status: z.enum(submissionStatuses).optional(),
  kind: kindSchema.optional(),
  /** `mine` for the member's own; everyone's needs the permission to see it. */
  whose: z.enum(['mine', 'everyone']).optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  cursor: cursorSchema.optional(),
});

export type SubmissionQuery = z.infer<typeof submissionQuerySchema>;

/** Where an answer sent from a phone ended up. */
export const answerOutcomes = [
  'applied',
  'waiting',
  'kept_phone',
  'kept_record',
  'rewritten',
] as const;

export const submissionSchema = submissionSummarySchema.extend({
  settledBy: memberSchema.nullable(),
  /** Every answer the phone changed, by the name the question has now. */
  changed: z.array(
    z.strictObject({
      fieldId: fieldIdSchema,
      label: z.string(),
      outcome: z.enum(answerOutcomes),
    }),
  ),
  /** The answers waiting to be settled, both sides of each. Empty once settled. */
  clashes: z.array(
    z.strictObject({
      field: fieldDefinitionSchema,
      record: fieldAnswerSchema,
      phone: fieldAnswerSchema,
    }),
  ),
  /** The phone's other answers, which wait with the clashes and are applied with them. */
  waiting: z.array(z.strictObject({ field: fieldDefinitionSchema, phone: fieldAnswerSchema })),
  /** Whether the member may settle or discard it. */
  canSettle: z.boolean(),
});

export type Submission = z.infer<typeof submissionSchema>;

/**
 * A choice for every clash: the record's answer as the member saw it, and
 * the answer to keep. When the record's is no longer what they saw, the
 * server refuses and they look again.
 */
export const settleInputSchema = z.strictObject({
  choices: z
    .record(fieldIdSchema, z.strictObject({ seen: answerInputSchema, keep: answerInputSchema }))
    .refine((choices) => Object.keys(choices).length <= MAX_FIELDS),
});

export type SettleInput = z.infer<typeof settleInputSchema>;
