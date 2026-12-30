// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fairfold asks of a mailing service (ADR 0131). Each service has an
// adapter that answers this and nothing else, so adding one changes no rule
// about who is sent or when. An adapter never decides anything, and no
// adapter has a way to subscribe again somebody who has left.

import type { AudienceThere, MailingServiceKey, ServiceProblem } from '../../contracts/index.ts';

/**
 * The service said no, or could not be asked. `stops` says the link itself
 * is at fault, so nothing else will get through until someone puts it right.
 * `later` says the same request may work after a wait, and `refused` that it
 * will not take this one person.
 */
export class ServiceFailure extends Error {
  readonly then: 'stops' | 'later' | 'refused';
  readonly problem: ServiceProblem | null;
  /** Why it would not take the person, as a code the console has words for. */
  readonly code: string | null;
  readonly waitSeconds: number;

  private constructor(
    then: ServiceFailure['then'],
    rest: { problem?: ServiceProblem; code?: string; waitSeconds?: number },
  ) {
    super(`The mailing service answered ${rest.problem ?? rest.code ?? then}.`);
    this.name = 'ServiceFailure';
    this.then = then;
    this.problem = rest.problem ?? null;
    this.code = rest.code ?? null;
    this.waitSeconds = rest.waitSeconds ?? 0;
  }

  static stops = (problem: ServiceProblem) => new ServiceFailure('stops', { problem });
  static later = (waitSeconds = 0) => new ServiceFailure('later', { waitSeconds });
  static refused = (code: string) => new ServiceFailure('refused', { code });
}

/** The person's details that leave Fairfold, with the tags: nothing else ever does. */
export interface Contact {
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
}

/** How an address stands at the service. */
export type Standing = 'subscribed' | 'unsubscribed' | 'bounced' | 'unconfirmed' | 'archived';

export interface Found {
  readonly standing: Standing;
  readonly firstName: string;
  readonly lastName: string;
  readonly tags: readonly string[];
  /** When they last unsubscribed, for one who is unsubscribed or archived. Null where the service does not say. */
  readonly leftAt: Date | null;
  /** When anything about them last changed there. */
  readonly changedAt: Date | null;
}

/** An address that stopped being subscribed there. */
export interface Change {
  readonly externalId: string;
  readonly standing: 'unsubscribed' | 'bounced' | 'archived';
  readonly at: Date | null;
}

/** A page of those who left: how they left, and how many of those come before it. */
export interface LeaversPage {
  readonly left: Change['standing'];
  readonly skip: number;
}

/** One audience in the account, by its id. */
export interface AudienceClient {
  /** The address's own row there, or null where there is none. `sent` says whether Fairfold sent it before. */
  find(externalId: string, sent: boolean): Promise<Found | null>;
  /** Adds an address that is not there. One that turns out to be there keeps its standing, and the answer is false unless that is subscribed. */
  add(externalId: string, contact: Contact): Promise<boolean>;
  /** Changes the names there, and leaves the standing alone. */
  rename(externalId: string, contact: Contact): Promise<void>;
  tag(
    externalId: string,
    change: { readonly on: readonly string[]; readonly off: readonly string[] },
  ): Promise<void>;
  unsubscribe(externalId: string): Promise<void>;
  archive(externalId: string): Promise<void>;
  /** Deletes the person and what the service recorded about them, for good. */
  erase(externalId: string): Promise<void>;
  /**
   * One page of those who stopped being subscribed since `since`, starting at
   * `from`, which is null for the first page and then the `next` of the page
   * before. `next` is null once everyone has been read.
   */
  leftSince(
    since: Date,
    from: LeaversPage | null,
  ): Promise<{ readonly changes: readonly Change[]; readonly next: LeaversPage | null }>;
}

export interface ServiceClient {
  account(): Promise<{ readonly name: string }>;
  audiences(): Promise<readonly AudienceThere[]>;
  /** The id the service has for an address, worked out from the address alone. */
  idOf(email: string): string;
  audience(audienceId: string): AudienceClient;
}

/** Opens a service with the key kept for it. */
export type OpenService = (service: MailingServiceKey, key: string | null) => ServiceClient;
