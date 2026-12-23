// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a module gives the platform for a change an agent may propose (ADR
// 0082), beside the route's own handler: how to read the part of the record
// the change touches, what each part becomes, and the words a person reads
// for a value. The route itself makes the change, so nothing here writes.

/** The record a proposed change is about, as a person knows it. */
export interface ProposedRecord {
  readonly id: string;
  /** Its name, such as an organisation's or an application's reference. */
  readonly label: string;
  /** Its page inside the funder's address, where it has one. */
  readonly path: string | null;
  /** The person or organisation the record is, where it is one. */
  readonly partyId: string | null;
}

export type ProposedValues = Readonly<Record<string, unknown>>;

interface ReadArgs<Tx, Context, Params> {
  readonly tx: Tx;
  readonly context: Context;
  readonly params: Params;
}

/**
 * One proposable change. Every value is plain JSON, keyed by the parts the
 * contract's `proposes.fields` names.
 */
export interface Proposable<Tx, Context, Params, Change, Body> {
  /**
   * The record, and each part as it stands. It fails as the route does for
   * a record that is missing or closed, and holds the record against
   * another change until the transaction ends.
   */
  readonly read: (
    args: ReadArgs<Tx, Context, Params>,
  ) => Promise<{ readonly record: ProposedRecord; readonly now: ProposedValues }>;
  /** What the parts would become. Left out, they become what the change names. */
  readonly becomes?: (now: ProposedValues, change: Change) => ProposedValues;
  /** The body the route is sent. Left out, it is every part as it stands with the change over it. */
  readonly body?: (now: ProposedValues, change: Change) => Body;
  /**
   * The words a person reads for some parts, where a value is an id, a code
   * or a structure. A part left out reads as its value.
   */
  readonly words?: (
    args: ReadArgs<Tx, Context, Params> & { readonly values: ProposedValues },
  ) => Promise<Readonly<Record<string, string | null>>>;
}
