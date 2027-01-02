// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the grants handlers read from the platform (ADR 0016). The module
// never imports from the API: the API passes in what a handler needs from
// the request and from the platform's own tables.

import type { AuditChanges } from '@pixel-scientists/db';
import type { EventDefinition } from '@pixel-scientists/domain/events';
import type { MeasuredAnswer, Measures } from '@pixel-scientists/domain/forms';
import type {
  Currency,
  CustomField,
  FieldProblem,
  Wording,
} from '@pixel-scientists/domain/platform';

import type {
  ConfigDiff,
  GrantsAuditAction,
  GrantsConfigEntityType,
  ReportPeriod,
} from '../../contracts/index.ts';
import type { GrantsTasks } from '../tasks/context.ts';
import type { Tx } from './tables.ts';

/** What a handler reads from the request context. */
export interface GrantsContext {
  readonly audit: {
    record(event: {
      readonly action: GrantsAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
  readonly session: { readonly tenant: string };
  readonly membership: { readonly id: string };
}

/** One saved version of an object's configuration, with the account of its author. */
export interface ConfigHistoryRow {
  readonly version: number;
  readonly createdAt: Date;
  readonly authorId: string;
  readonly authorUserId: string;
  readonly diff: unknown;
}

/** The request and the member whose action causes an event; the platform adds the tenant. */
export interface EventCause {
  readonly requestId: string;
  readonly membershipId: string;
}

/** Where a payment that grants asked Payments to make stands (ADR 0052). */
export interface SentPaymentState {
  readonly status: 'waiting' | 'in_run' | 'paid';
  readonly paidOn: string | null;
  /** Where the bank sent an earlier payment back and Payments pays it again, the day it came back (#285). */
  readonly cameBackOn?: string | null;
}

/** The bank sent the payment back, and no payment run holds it since: the grantee is still waiting. */
export const waitsAgain = ({ status, cameBackOn }: SentPaymentState): boolean =>
  status === 'waiting' && (cameBackOn ?? null) !== null;

/** A sent progress report's figures, for the tool that keeps the funder's outcomes (#397). */
export interface ReportFigures {
  readonly applicationId: string;
  readonly programmeId: string;
  readonly reportId: string;
  readonly covers: ReportPeriod;
  /** One figure for each indicator the report asks for and the grantee answered. */
  readonly figures: readonly MeasuredAnswer[];
}

/**
 * Payments, as grants reaches it: through Payments' own contract, in the
 * request's transaction, never through its tables (ADR 0052). Each source is
 * an instalment's id.
 */
export interface GrantsPayments {
  /** Whether Payments is switched on for the tenant. */
  on(tx: Tx): Promise<boolean>;
  /** The funder's day Payments was last switched on; null where it is off. */
  since(tx: Tx): Promise<string | null>;
  /** Asks Payments to pay the instalment, once however often it is asked. */
  request(
    tx: Tx,
    context: GrantsContext,
    ask: {
      readonly paymentId: string;
      readonly payeePartyId: string;
      readonly amountMinor: number;
      /** The award's currency, its round's (#144). */
      readonly currency: Currency;
      readonly dueOn: string;
    },
  ): Promise<'sent' | { readonly noRate: Currency }>;
  /** Cancels the instalment's request while it waits; says why not where it is too late. */
  cancel(
    tx: Tx,
    context: GrantsContext,
    paymentId: string,
  ): Promise<'cancelled' | 'in_run' | 'paid' | 'none'>;
  /** Where each instalment's request stands, by instalment id. One with no request is left out. */
  states(tx: Tx, paymentIds: readonly string[]): Promise<ReadonlyMap<string, SentPaymentState>>;
  /** Whether Payments recorded this repayment, for money it was owed, and so is where it is voided. */
  holdsRepayment(tx: Tx, repaymentId: string): Promise<boolean>;
  /**
   * What is still owed on a grant, the first agreed first: nothing where Payments is off. Locked
   * where it is about to be paid, before the grant is, as Payments locks them.
   */
  owedOn(tx: Tx, grantId: string, lock: boolean): Promise<readonly OwedOnGrant[]>;
  /** Counts a repayment as money that came in for what is owed, so both say the same (#1221). */
  settleOwed(
    tx: Tx,
    context: GrantsContext,
    paid: {
      readonly owedId: string;
      readonly repaymentId: string;
      readonly amountMinor: number;
      readonly receivedOn: string;
      readonly reference: string | null;
    },
  ): Promise<void>;
}

/** One amount owed back on a grant, as Payments keeps it. */
export interface OwedOnGrant {
  readonly id: string;
  readonly leftMinor: number;
  /** Somebody has asked to write it off, and nobody has decided. */
  readonly writeOffWaiting: boolean;
}

/** What the platform passes in. */
export interface GrantsDependencies {
  /** Payments' contract, where the server has Payments. */
  readonly payments?: GrantsPayments | undefined;
  /**
   * Hands a sent report's figures to the funder's outcomes, in the request's transaction. Called
   * when a report that asks for any is sent, and again when it is sent back and sent again.
   */
  readonly takeReportFigures?:
    ((tx: Tx, context: object, report: ReportFigures) => Promise<void>) | undefined;
  /**
   * Which of these indicators the funder keeps now, by id, for a set-up file
   * whose report form asks for some. Left out, none.
   */
  readonly indicatorsHere?:
    ((tx: Tx, asked: readonly Measures[]) => Promise<ReadonlySet<string>>) | undefined;
  /** How many follow-ups from visits to an application are not done yet. Left out, none are known of. */
  readonly visitFollowUps?: ((tx: Tx, applicationId: string) => Promise<number>) | undefined;
  /**
   * Adds fields to the funder's own, in the request's transaction and as the
   * member who asked, once grants has checked that they may change the
   * settings. Left out, a set-up file's new fields are left behind.
   */
  readonly addCustomFields?:
    ((tx: Tx, context: object, fields: readonly CustomField[]) => Promise<void>) | undefined;
  /** The platform's tasks (issue 179). Left out, rounds make no tasks. */
  readonly tasks?: GrantsTasks | undefined;
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words, with the fields at fault. */
  readonly refuse: (status: 400 | 409, detail: string, errors?: readonly FieldProblem[]) => Error;
  readonly tenantTimeZone: (tx: Tx, tenant: string) => Promise<string>;
  /**
   * The stage names the tenant's new rounds start with, in order, from its
   * settings. None, or left out, means the shipped defaultStageNames.
   */
  readonly tenantDefaultStages?: (tx: Tx, tenant: string) => Promise<readonly string[]>;
  /**
   * The tenant's own words (its Wording settings), for the stages a new
   * prize or challenge round starts with. Left out, the shipped words.
   */
  readonly tenantWords?: (tx: Tx, tenant: string) => Promise<Wording>;
  /**
   * Publishes an event in the request's transaction (ADR 0034), so its jobs commit or roll back
   * with the change. The platform checks the data against the event and fills in the envelope.
   */
  readonly publish: <E extends EventDefinition>(
    tx: Tx,
    event: E,
    data: E['data']['_zod']['input'],
    cause: EventCause,
  ) => Promise<void>;
  /** Writes the entity's next configuration version (rule 10) in the request's transaction. */
  readonly recordConfig: (
    tx: Tx,
    authorId: string,
    entityType: GrantsConfigEntityType,
    entityId: string,
    diff: ConfigDiff,
  ) => Promise<void>;
  readonly configHistory: (
    tx: Tx,
    entityType: GrantsConfigEntityType,
    entityId: string,
  ) => Promise<readonly ConfigHistoryRow[]>;
}

export interface ProgrammeParams {
  readonly params: { readonly programmeId: string };
}

export interface RoundParams {
  readonly params: { readonly roundId: string };
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: GrantsContext;
  readonly input: I;
}
