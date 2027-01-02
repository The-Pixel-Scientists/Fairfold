// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a tool puts its records in the Field App (ADR 0016, ADR 0080). The
// API's composition collects one FieldSource for each kind of record, as it
// does task owners, and hands them all to `fieldHandlers`. The Field App
// knows a record only as the short form its source describes; the source
// reads and saves it through the tool's own code, so the tool's own checks
// and audit events hold for what comes from a phone.
//
// A source must never offer special category data, bank details, or a
// record whose reading is limited to named people. Nothing here can mark
// such a field as allowed (ADR 0080, "What a phone may hold").

import type { Transaction } from '@pixel-scientists/db';
import type { Permission, SwitchableModuleId } from '@pixel-scientists/domain/platform';

import type { FieldAnswer, FieldDefinition, Packet } from '../contracts/index.ts';

/** A record as the phone will hold it, and as it is compared when it comes back. */
export interface FieldRecord extends Pick<
  Packet,
  'title' | 'detail' | 'on' | 'about' | 'photoRoom'
> {
  /** The person or organisation the record is about, for the audit log, subject access and erasure. */
  readonly subjectPartyId: string | null;
  readonly fields: readonly FieldDefinition[];
  /** The answer of every field that holds one: not `additions` or `photos`. */
  readonly answers: Readonly<Record<string, FieldAnswer>>;
}

/** What to change on the record: only the answers named, and photos to add. */
export interface FieldChange {
  readonly answers: Readonly<Record<string, FieldAnswer>>;
  readonly photos: readonly {
    readonly fileId: string;
    readonly fieldId: string | null;
    readonly caption: string;
  }[];
}

export interface OfferedRecord {
  readonly recordId: string;
  readonly title: string;
  readonly detail: string;
  /** The day it is planned for, `YYYY-MM-DD`, or null. */
  readonly on: string | null;
}

export interface FieldSource<Tx = Transaction<unknown>, Context = never> {
  /** `<module>.<record>`, unique among the sources. */
  readonly kind: string;
  /** What a member calls one, such as "Monitoring visit". */
  readonly label: string;
  readonly module: SwitchableModuleId;
  /** The tool's own permission that both reads and changes the record. */
  readonly permission: Permission;
  /** The record's page in the console, inside the organisation's address. */
  readonly path: (recordId: string) => string;
  /** The records this member may want to take out: theirs, and still to do. */
  readonly offered: (tx: Tx, membershipId: string) => Promise<readonly OfferedRecord[]>;
  readonly titles: (tx: Tx, recordIds: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** Null when the tenant has no such record. */
  readonly read: (tx: Tx, recordId: string) => Promise<FieldRecord | null>;
  /** Writes the tool's own audit event for a read of the record. */
  readonly recordRead: (
    tx: Tx,
    context: Context,
    recordId: string,
    subjectPartyId: string | null,
  ) => Promise<void>;
  /**
   * Refuses what a phone sent that the record can never take, before any of it
   * is held for somebody to settle: the phone still has it and can put it right.
   */
  readonly check: (tx: Tx, recordId: string, answers: FieldChange['answers']) => Promise<void>;
  /** Saves the changes as the member acting, with the tool's own checks and audit events. */
  readonly change: (
    tx: Tx,
    context: Context,
    recordId: string,
    change: FieldChange,
  ) => Promise<void>;
  /**
   * Keeps what a phone said that nobody used, once a clash is settled, in the
   * record's own history (ADR 0141): the record never said it. `fields` are
   * those with an answer here.
   */
  readonly keepUnused: (
    tx: Tx,
    context: Context,
    recordId: string,
    unused: {
      readonly fields: readonly FieldDefinition[];
      readonly answers: Readonly<Record<string, FieldAnswer>>;
    },
  ) => Promise<void>;
}
