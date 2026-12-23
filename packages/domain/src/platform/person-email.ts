// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a tool needs from the platform to email somebody outside the
// organisation's team: the candidate, volunteer or member a notice row is
// about. The tool chooses the words and keeps the row; the platform finds the
// address, sends, and says what became of it.

/** What the words of an email may use. */
export interface PersonEmailFacts {
  readonly organisation: string;
  /** The person's given name, or null when their record has none. */
  readonly givenName: string | null;
  /** The tool's page about them on the portal. */
  readonly link: string;
}

export interface PersonEmail {
  readonly subject: string;
  readonly text: string;
}

/** What became of one attempt, as a notice row keeps it. */
export type PersonEmailResult =
  | { readonly status: 'sent'; readonly code: null }
  | { readonly status: 'skipped'; readonly code: 'no_recipient' }
  | { readonly status: 'failed'; readonly code: 'delivery_failed' };

/** One attempt, or `retry` when the mail server could not be reached. */
export type SendPersonEmail<Tx> = (
  tx: Tx,
  input: {
    /** Null when the row's person is no longer known. */
    readonly personId: string | null;
    readonly requestId: string;
    readonly words: (facts: PersonEmailFacts) => PersonEmail;
  },
) => Promise<PersonEmailResult | 'retry'>;

/** `done` when the row is finished or was already, `missing` for no such row. */
export type NoticeOutcome = 'done' | 'retry' | 'missing';
