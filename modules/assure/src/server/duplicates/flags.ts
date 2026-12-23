// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Duplicate flags (ADR 0025, ADR 0031, rule 9). A flag asks staff to look at
// two parties that may be one, or that are paid into one bank account. It is
// worked out when asked for, from party's own candidates, with party's
// thresholds, and from the pairs Payments finds by fingerprint. Nothing
// here changes, holds, scores or links a party or an application. A flag
// holds two party ids and a signal, never a name, identifier, email or
// phone, and nothing about an account.
//
// A flag's id is derived from its two parties, in a fixed order, and its
// signal, so the same flag has the same id whichever party it is listed
// for. Listing a flag records its id, parties and signal (so it can be
// dismissed later) and nothing else; dismissing one needs a named member and
// a reason from the list, and a dismissed flag is listed with its dismissal.

import { idSchema } from '@pixel-scientists/domain';
import type {
  DuplicateSignal as PartySignal,
  PartyMerges,
} from '@pixel-scientists/party/contracts';
import type { PartyRequest } from '@pixel-scientists/party/server';

import {
  duplicateSignals,
  flagDismissalInputSchema,
  MAX_SHARED,
  reasonsFor,
  type DuplicateFlag,
  type SharedBankDetailsList,
} from '../../contracts/index.ts';
import type { Applicant, ChecklistContext, Tx } from '../checklists/context.ts';
import { dismiss, lockFlag, recordFlags, type FlagKey, type StoredFlag } from './store.ts';

/** Who a party is, for a list that names it. */
export type NamedParty = NonNullable<DuplicateFlag['otherParty']>;

type FlagSignal = (typeof duplicateSignals)[number];

/**
 * What each of party's signals raises. A claimed identifier is only typed,
 * and typing an identifier never links anyone (ADR 0025), so it raises none.
 */
const RAISES: Record<PartySignal, FlagSignal | null> = {
  verified_identifier: 'shared_identifier',
  claimed_identifier: null,
  name: 'similar_name',
  name_and_postcode: 'similar_name',
  name_and_organisation: 'similar_name',
  email: 'shared_contact_point',
};

/** What the handlers read from the request context: party's request, as party's contract takes it, and the audit of assure's own events. */
export interface DuplicateContext {
  readonly audit: PartyRequest['audit'] & Pick<ChecklistContext['audit'], 'record'>;
  readonly membership: { readonly id: string };
}

export interface DuplicateDependencies {
  /** A failure that reads exactly as a missing record does. */
  readonly notFound: () => Error;
  /** A failure the caller can fix, in plain words that show nothing they sent. */
  readonly refuse: (status: 400 | 409, detail: string) => Error;
  /** Party's contract: candidates, and whether the tenant has the party. */
  readonly parties: Pick<PartyMerges<PartyRequest>, 'duplicateCandidates' | 'resolveParty'>;
  /** The application's organisation and applicant, through grants' server; null when missing, a draft or grants is off. */
  readonly readApplicant: (tx: Tx, applicationId: string) => Promise<Applicant | null>;
  /** The pairs of payees with one bank account, or one payee's, through Payments' server; none while it is off. */
  readonly readSharedDetails: (
    tx: Tx,
    ask: { readonly partyId?: string; readonly limit: number },
  ) => Promise<
    readonly { readonly partyId: string; readonly otherPartyId: string; readonly since: string }[]
  >;
  /** Who each party is, by id, through party's server; one that is gone is left out. */
  readonly readNames: (tx: Tx, ids: readonly string[]) => Promise<ReadonlyMap<string, NamedParty>>;
  /** SHA-256 of a text, in lower-case hex, which this module may not compute itself. */
  readonly digest: (text: string) => string;
}

interface Args<I> {
  readonly tx: Tx;
  readonly context: DuplicateContext;
  readonly input: I;
}

/** A UUID derived from the parts, so a flag keeps its id. */
export function flagId(digest: (text: string) => string, ...parts: readonly string[]): string {
  const hex = digest(parts.join('|'));
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const strongest = (flag: DuplicateFlag) => duplicateSignals.indexOf(flag.signal);

export function duplicateHandlers(deps: DuplicateDependencies) {
  const idOrNotFound = (value: unknown): string => {
    const parsed = idSchema.safeParse(value);
    if (!parsed.success) throw deps.notFound();
    return parsed.data;
  };
  const requestOf = (tx: Tx, { audit, membership }: DuplicateContext): PartyRequest => ({
    tx,
    audit,
    membership,
  });

  /** The flag as stored, which holds its two parties in a fixed order. */
  const keyOf = (partyId: string, otherPartyId: string, signal: FlagKey['signal']): FlagKey => {
    const [low, high] = partyId < otherPartyId ? [partyId, otherPartyId] : [otherPartyId, partyId];
    return { id: flagId(deps.digest, low, high, signal), partyId: low, otherPartyId: high, signal };
  };

  const shown = (
    stored: StoredFlag,
    partyId: string,
    otherPartyId: string,
    applicationId: string | null,
    otherParty: NamedParty | null = null,
  ): DuplicateFlag => ({
    id: stored.id,
    partyId,
    otherPartyId,
    applicationId,
    otherApplicationId: null,
    signal: stored.signal,
    otherParty,
    raisedAt: stored.raisedAt,
    dismissal: stored.dismissal,
  });

  /** The flags raised for one party, from party's candidates and Payments' pairs, recorded as listed. */
  async function flagsFor(
    request: PartyRequest,
    partyId: string,
    applicationId: string | null,
  ): Promise<DuplicateFlag[]> {
    const candidates = await deps.parties.duplicateCandidates(request, partyId);
    const raised = candidates.flatMap(({ partyId: otherPartyId, signals }) =>
      [...new Set(signals.map((signal) => RAISES[signal]))].flatMap((signal) =>
        signal === null ? [] : [{ otherPartyId, key: keyOf(partyId, otherPartyId, signal) }],
      ),
    );
    const shared = await deps.readSharedDetails(request.tx, { partyId, limit: MAX_SHARED });
    for (const pair of shared) {
      const otherPartyId = pair.partyId === partyId ? pair.otherPartyId : pair.partyId;
      raised.push({ otherPartyId, key: keyOf(partyId, otherPartyId, 'shared_bank_details') });
    }
    const names = await deps.readNames(
      request.tx,
      raised.flatMap(({ otherPartyId, key }) =>
        key.signal === 'shared_bank_details' ? [otherPartyId] : [],
      ),
    );
    const stored = await recordFlags(
      request.tx,
      request.membership.id,
      raised.map(({ key }) => key),
    );
    return raised.flatMap(({ otherPartyId, key }) => {
      const flag = stored.get(key.id);
      if (flag === undefined) return [];
      const name = key.signal === 'shared_bank_details' ? (names.get(otherPartyId) ?? null) : null;
      return [shown(flag, partyId, otherPartyId, applicationId, name)];
    });
  }

  const ordered = (flags: DuplicateFlag[]) =>
    flags.sort(
      (a, b) => strongest(a) - strongest(b) || a.otherPartyId.localeCompare(b.otherPartyId),
    );

  /** Flags for the application's organisation, and for the person who applied. */
  async function listApplicationDuplicateFlags({
    tx,
    context,
    input,
  }: Args<{ params: { applicationId: string } }>) {
    const applicationId = idOrNotFound(input.params.applicationId);
    const applicant = await deps.readApplicant(tx, applicationId);
    if (applicant === null) throw deps.notFound();
    const request = requestOf(tx, context);
    const flags = [
      ...(applicant.organisationId === null
        ? []
        : await flagsFor(request, applicant.organisationId, applicationId)),
      ...(await flagsFor(request, applicant.applicantPersonId, applicationId)),
    ];
    return { flags: ordered(flags) };
  }

  async function listPartyDuplicateFlags({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string } }>) {
    const partyId = idOrNotFound(input.params.partyId);
    const request = requestOf(tx, context);
    if ((await deps.parties.resolveParty(request, partyId)) === null) throw deps.notFound();
    return { flags: ordered(await flagsFor(request, partyId, null)) };
  }

  /** Dismisses a flag once, with a reason from the list, as the member in the session. */
  async function dismissDuplicateFlag({
    tx,
    context,
    input,
  }: Args<{ params: { flagId: string }; body: unknown }>) {
    const id = idOrNotFound(input.params.flagId);
    const body = flagDismissalInputSchema.safeParse(input.body);
    if (!body.success) throw deps.refuse(400, 'Choose a reason from the list.');
    const flag = await lockFlag(tx, id);
    if (flag === undefined) throw deps.notFound();
    if (flag.dismissal !== null) throw deps.refuse(409, 'This flag has already been dismissed.');
    if (!reasonsFor(flag.signal).includes(body.data.reason)) {
      throw deps.refuse(400, 'Choose a reason from the list.');
    }
    const dismissed = await dismiss(tx, id, body.data.reason, context.membership.id);
    await context.audit.record({
      action: 'assure.duplicate_flag.dismissed',
      entityId: id,
      subjectPartyId: dismissed.partyId,
      changes: { 'assure.duplicate_flag.dismiss_reason': { after: body.data.reason } },
    });
    const names =
      dismissed.signal === 'shared_bank_details'
        ? await deps.readNames(tx, [dismissed.otherPartyId])
        : undefined;
    return shown(
      dismissed,
      dismissed.partyId,
      dismissed.otherPartyId,
      null,
      names?.get(dismissed.otherPartyId) ?? null,
    );
  }

  /** Every pair of payees with one account, each with its flag, recorded as listed. */
  async function listSharedBankDetails({
    tx,
    context,
  }: Omit<Args<unknown>, 'input'>): Promise<SharedBankDetailsList> {
    const found = await deps.readSharedDetails(tx, { limit: MAX_SHARED + 1 });
    const pairs = found.slice(0, MAX_SHARED).map((pair) => ({
      pair,
      key: keyOf(pair.partyId, pair.otherPartyId, 'shared_bank_details'),
    }));
    const stored = await recordFlags(
      tx,
      context.membership.id,
      pairs.map(({ key }) => key),
    );
    const names = await deps.readNames(
      tx,
      pairs.flatMap(({ key }) => [key.partyId, key.otherPartyId]),
    );
    return {
      pairs: pairs.flatMap(({ pair, key }) => {
        const flag = stored.get(key.id);
        const [party, otherParty] = [names.get(key.partyId), names.get(key.otherPartyId)];
        // A payee that has been merged or erased since has no name, and nothing to look into.
        if (flag === undefined || party === undefined || otherParty === undefined) return [];
        return [
          {
            flag: shown(flag, key.partyId, key.otherPartyId, null, otherParty),
            party: { id: key.partyId, ...party },
            otherParty: { id: key.otherPartyId, ...otherParty },
            since: pair.since,
          },
        ];
      }),
      truncated: found.length > MAX_SHARED,
    };
  }

  return {
    listApplicationDuplicateFlags,
    listPartyDuplicateFlags,
    dismissDuplicateFlag,
    listSharedBankDetails,
  };
}
