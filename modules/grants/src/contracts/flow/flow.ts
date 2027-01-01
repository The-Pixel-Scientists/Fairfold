// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's flow (migration 0321): how applications arrive in its stages and
// move between them, drawn in the flow designer rather than written as
// configuration. A round with no flow works as rounds always have: every
// application arrives in the first stage and staff who triage may move it
// to any stage. A flow adds, all optional:
//
// - Arrival rules, tried in order when an application is sent: the first
//   whose conditions all hold sends it to its stage; with none, it goes to
//   the first stage.
// - Paths between stages (or from any stage). Each may hold only when its
//   conditions do, and may need sign-off, always or only when its sign-off
//   conditions hold. Sign-off goes through the approval engine (ADR 0038):
//   the move waits until enough members who may sign off have approved it,
//   never including whoever asked. With `open` off, only drawn paths can be
//   taken; with it on, any move can be made and a drawn path adds its rules.
// - Actions when an application arrives in a stage: give it an owner (a
//   member, or the member of a team with the fewest applications in the
//   round), add a label, or set one of the funder's own fields.
//
// Conditions read the application's answers, the funder's own fields on the
// application and the organisation, and the amount asked for in its budget.
// Nothing in a flow runs on a timer (rule 9): rules are applied when a named
// member or applicant acts. The flow is the round's configuration, so each
// change writes a configuration version and an audit event (rule 10).

import { idSchema } from '@pixel-scientists/domain';
import { fieldIdSchema } from '@pixel-scientists/domain/forms';
import {
  currencySchema,
  customFieldKeySchema,
  customValueSchema,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

/** A rule's, path's or action's own id: stable, so a sign-off request can name the path it was for. */
export const flowItemIdSchema = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);

export const MAX_ARRIVAL_RULES = 20;
export const MAX_PATHS = 200;
export const MAX_ACTIONS = 100;
export const MAX_CONDITIONS = 10;

/** What a condition reads. */
export const conditionSources = {
  answer: 'An answer on the application form',
  grant_field: 'One of your fields on the application',
  organisation_field: "One of your fields on the applicant's organisation",
  amount: 'The amount asked for',
} as const;

export type ConditionSource = keyof typeof conditionSources;

/** How a condition tests what it reads. */
export const conditionTests = {
  is: 'is',
  is_not: 'is not',
  includes: 'includes',
  at_least: 'is at least',
  at_most: 'is at most',
  answered: 'is filled in',
  not_answered: 'is empty',
} as const;

export type ConditionTest = keyof typeof conditionTests;

const enumOf = <T extends string>(record: Record<T, string>) =>
  z.enum(Object.keys(record) as [T, ...T[]]);

/**
 * One test of one value. `ref` names the form question (an answer), the
 * field's key (a field), or is empty (the amount, in pence). `value` is what
 * it is tested against: a choice's value or key, a number, yes or no, or null
 * for the tests that need none.
 */
export const flowConditionSchema = z
  .strictObject({
    source: enumOf(conditionSources),
    ref: z.union([fieldIdSchema, customFieldKeySchema, z.literal('')]),
    test: enumOf(conditionTests),
    value: z.union([z.string().max(200), z.number(), z.boolean(), z.null()]),
  })
  .superRefine((condition, issue) => {
    const needsValue = condition.test !== 'answered' && condition.test !== 'not_answered';
    if (needsValue && condition.value === null) {
      issue.addIssue({ code: 'custom', path: ['value'], message: 'Say what to test it against' });
    }
    if ((condition.source === 'amount') !== (condition.ref === '')) {
      issue.addIssue({
        code: 'custom',
        path: ['ref'],
        message: 'Choose the question or field the condition reads',
      });
    }
    if (condition.source === 'amount' && !['at_least', 'at_most'].includes(condition.test)) {
      issue.addIssue({
        code: 'custom',
        path: ['test'],
        message: 'Test an amount as at least or at most a sum',
      });
    }
  });

export type FlowCondition = z.infer<typeof flowConditionSchema>;

const conditions = z.array(flowConditionSchema).max(MAX_CONDITIONS);

export const arrivalRuleSchema = z.strictObject({
  id: flowItemIdSchema,
  /** Every condition must hold. A rule needs at least one, or it would always win. */
  when: conditions.min(1, { error: 'Give the rule at least one condition' }),
  to: idSchema,
});

export type ArrivalRule = z.infer<typeof arrivalRuleSchema>;

/** When a path needs sign-off. */
export const signOffs = {
  never: 'No sign-off',
  always: 'Always needs sign-off',
  when: 'Needs sign-off when…',
} as const;

export const flowPathSchema = z.strictObject({
  id: flowItemIdSchema,
  /** A stage's id, or `any` for a path from every other stage. */
  from: z.union([idSchema, z.literal('any')]),
  to: idSchema,
  /** The button's words, such as "Send to panel". Empty for "Move to <stage>". */
  label: z.string().trim().max(60).default(''),
  /** The path can be taken only when every condition holds. */
  when: conditions.default([]),
  signOff: enumOf(signOffs).default('never'),
  /** With `signOff: when`, sign-off is needed when every one of these holds. */
  signOffWhen: conditions.default([]),
});

export type FlowPath = z.infer<typeof flowPathSchema>;

/** What happens when an application arrives in a stage. */
export const flowActionSchema = z.discriminatedUnion('do', [
  z.strictObject({
    id: flowItemIdSchema,
    stage: idSchema,
    do: z.literal('owner'),
    member: idSchema,
  }),
  z.strictObject({ id: flowItemIdSchema, stage: idSchema, do: z.literal('team'), team: idSchema }),
  z.strictObject({
    id: flowItemIdSchema,
    stage: idSchema,
    do: z.literal('label'),
    label: idSchema,
  }),
  z.strictObject({
    id: flowItemIdSchema,
    stage: idSchema,
    do: z.literal('field'),
    key: customFieldKeySchema,
    value: customValueSchema,
  }),
]);

export type FlowAction = z.infer<typeof flowActionSchema>;

export const actionKinds = {
  owner: 'Give it an owner',
  team: 'Share it out among a team',
  label: 'Add a label',
  field: 'Set one of your fields',
} as const;

/** Stage positions on the designer's canvas, so the drawing keeps the layout the manager gave it. */
const layoutSchema = z.record(
  idSchema,
  z.strictObject({ x: z.int().min(0).max(4000), y: z.int().min(0).max(4000) }),
);

export const flowSchema = z
  .strictObject({
    /** Staff may also move applications between stages no path joins. */
    open: z.boolean(),
    arrival: z.array(arrivalRuleSchema).max(MAX_ARRIVAL_RULES),
    paths: z.array(flowPathSchema).max(MAX_PATHS),
    actions: z.array(flowActionSchema).max(MAX_ACTIONS),
    layout: layoutSchema.default({}),
  })
  .superRefine((flow, issue) => {
    const ids = [
      ...flow.arrival.map(({ id }) => id),
      ...flow.paths.map(({ id }) => id),
      ...flow.actions.map(({ id }) => id),
    ];
    if (new Set(ids).size !== ids.length) {
      issue.addIssue({
        code: 'custom',
        path: ['paths'],
        message: 'Each rule, path and action needs its own id',
      });
    }
    const pairs = flow.paths.map(({ from, to }) => `${from}>${to}`);
    pairs.forEach((pair, index) => {
      if (pairs.indexOf(pair) !== index) {
        issue.addIssue({
          code: 'custom',
          path: ['paths', index, 'to'],
          message: 'There is already a path between these stages',
        });
      }
    });
    flow.paths.forEach((path, index) => {
      if (path.from === path.to) {
        issue.addIssue({
          code: 'custom',
          path: ['paths', index, 'to'],
          message: 'A path goes to another stage',
        });
      }
      if (path.signOff === 'when' && path.signOffWhen.length === 0) {
        issue.addIssue({
          code: 'custom',
          path: ['paths', index, 'signOffWhen'],
          message: 'Say when the move needs sign-off',
        });
      }
    });
  });

export type Flow = z.infer<typeof flowSchema>;
export type FlowInput = z.input<typeof flowSchema>;

/** A round's flow as the designer reads it: the flow, or null for a round that moves freely. */
export const roundFlowSchema = z.object({
  flow: flowSchema.nullable(),
  /** When the round last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type RoundFlow = z.infer<typeof roundFlowSchema>;

/** What the designer offers to build conditions and actions from. */
export const flowOptionsSchema = z.object({
  /** The questions of the round's latest form that a condition can read. */
  questions: z.array(
    z.object({
      id: fieldIdSchema,
      label: z.string(),
      type: z.string(),
      options: z.array(z.object({ value: z.string(), label: z.string() })),
    }),
  ),
  /** The funder's own fields on applications and on organisations. */
  fields: z.array(
    z.object({
      record: z.enum(['grant', 'organisation']),
      key: z.string(),
      label: z.string(),
      type: z.string(),
      options: z.array(z.object({ key: z.string(), label: z.string() })),
    }),
  ),
  /** Members who may read applications, who can own one. */
  members: z.array(z.object({ id: idSchema, name: z.string() })),
  /** The round's currency, which amounts asked for and answered are in (#238). */
  currency: currencySchema,
  /** The funder's base currency, which its own money fields are in. */
  baseCurrency: currencySchema,
  /**
   * Whether the round asks for budget lines, which "the amount asked for"
   * adds up (#237). Without them the amount is never known: a condition
   * reads the form's own amount question instead.
   */
  budgetLines: z.boolean(),
  teams: z.array(z.object({ id: idSchema, name: z.string(), members: z.int() })),
  labels: z.array(z.object({ id: idSchema, name: z.string() })),
});

export type FlowOptions = z.infer<typeof flowOptionsSchema>;

/** A move waiting for sign-off, or signed off and waiting to be made, on a submission's page. */
export const stageMoveSchema = z.object({
  id: idSchema,
  fromStage: z.object({ id: idSchema, name: z.string() }),
  toStage: z.object({ id: idSchema, name: z.string() }),
  status: z.enum(['requested', 'moved', 'rejected', 'withdrawn', 'superseded']),
  requestedBy: z.object({ id: idSchema, name: z.string() }),
  requestedAt: z.iso.datetime(),
  mine: z.boolean(),
  approval: z.object({
    requestId: idSchema,
    status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
    approvals: z.int(),
    requiredApprovals: z.int(),
    canDecide: z.boolean(),
  }),
});

export type StageMove = z.infer<typeof stageMoveSchema>;

/** Where a submission can go from its stage, and any move waiting on sign-off. */
export const submissionFlowSchema = z.object({
  /** Each stage it may move to now, and whether that move needs sign-off. */
  next: z.array(
    z.object({
      stage: z.object({ id: idSchema, name: z.string() }),
      label: z.string(),
      signOff: z.boolean(),
    }),
  ),
  waiting: stageMoveSchema.nullable(),
});

export type SubmissionFlow = z.infer<typeof submissionFlowSchema>;
