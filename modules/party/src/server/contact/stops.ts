// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member of staff records when somebody rings or writes to say stop
// (ADR 0033): a suppression for each channel, and the end of any consent it
// covers, as the person's own unsubscribe does, so that the consent history
// and every count agree. Each row has its audit event, which names fields
// and never values. A suppression is never changed or taken away, and one made
// on a record that was merged into this person's stops them too. Undoing a merge
// gives both records what was asked for while they were one.

import type { DB } from '@pixel-scientists/db/generated/party';
import { consentPurposeLabel } from '@pixel-scientists/domain/platform';

import type { ConsentChannel, ContactStopInput, ContactStops } from '../../contracts/index.ts';
import type { PartyAudit } from '../handlers.ts';
import { consentPurposesIn } from '../purposes.ts';
import { partyMergeSet } from '../subject-data.ts';
import { partyDb, type Tx } from '../tables.ts';
import { emailRecipient } from './check.ts';

type StopTables = Pick<DB, 'party.current_consent' | 'party.suppression'>;

const stopDb = (tx: Tx) => partyDb(tx).$extendTables<StopTables>();

/** Who records a stop, and where its audit events go. */
export interface StopContext {
  readonly audit: Pick<PartyAudit, 'record'>;
  readonly membership: { readonly id: string };
}

/** The keyed hash of an address, where the server has the suppression secret; otherwise none is kept. */
export type HashAddress = (
  tenantId: string,
  address: string,
) => { readonly hash: Buffer; readonly keyVersion: number } | null;

const fields = (table: string, columns: readonly string[]) =>
  Object.fromEntries(columns.map((column) => [`${table}.${column}`, {}]));

export async function contactStops(tx: Tx, personId: string): Promise<ContactStops> {
  const purposes = await consentPurposesIn(tx);
  const people = await partyMergeSet(tx, personId);
  const choices = await stopDb(tx)
    .selectFrom('party.current_consent')
    .select(['purpose', 'channel', 'state', 'suppressed', 'recorded_at'])
    .where('person_id', '=', personId)
    .orderBy('purpose')
    .orderBy('channel')
    .execute();
  const stops = await stopDb(tx)
    .selectFrom('party.suppression')
    .select(['id', 'purpose', 'channel', 'reason', 'recorded_at'])
    .where('person_id', 'in', people)
    .where('reason', '<>', 'bounced')
    .orderBy('recorded_at', 'desc')
    .orderBy('id')
    .execute();
  return {
    purposes: purposes.map(({ key, label, archived }) => ({ key, label, archived })),
    choices: choices.flatMap(({ purpose, channel, state, suppressed, recorded_at: at }) =>
      purpose === null || channel === null || at === null
        ? []
        : [
            {
              purpose,
              purposeLabel: consentPurposeLabel(purposes, purpose),
              channel: channel as ConsentChannel,
              allowed: state === 'given' && suppressed !== true,
              recordedAt: at.toISOString(),
            },
          ],
    ),
    stops: stops.map((stop) => ({
      id: stop.id,
      channel: stop.channel as ConsentChannel,
      purposeLabel: stop.purpose === null ? null : consentPurposeLabel(purposes, stop.purpose),
      reason: stop.reason as ContactStops['stops'][number]['reason'],
      recordedAt: stop.recorded_at.toISOString(),
    })),
  };
}

/**
 * Whether a stop at least as wide is on this very record, with nothing agreed from the person's
 * account since. One on a record merged into it does not count, or undoing the merge would lose
 * what they asked for here.
 */
async function stoppedAlready(
  tx: Tx,
  personId: string,
  channel: ConsentChannel,
  purpose: string | null,
): Promise<boolean> {
  const people = await partyMergeSet(tx, personId);
  const row = await stopDb(tx)
    .selectFrom('party.suppression as s')
    .select('s.id')
    .where('s.person_id', '=', personId)
    .where('s.channel', '=', channel)
    .where('s.reason', '<>', 'bounced')
    .where((eb) =>
      purpose === null
        ? eb('s.purpose', 'is', null)
        : eb.or([eb('s.purpose', 'is', null), eb('s.purpose', '=', purpose)]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('party.consent as g')
            .select('g.id')
            .where('g.person_id', 'in', people)
            .where('g.channel', '=', channel)
            .where('g.state', '=', 'given')
            .where('g.source', '=', 'portal')
            .whereRef('g.recorded_at', '>', 's.recorded_at')
            .$if(purpose !== null, (query) => query.where('g.purpose', '=', purpose ?? '')),
        ),
      ),
    )
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** Ends what the person agrees to now on the channel, for one purpose or for all of them. */
async function endConsent(
  tx: Tx,
  { audit, membership }: StopContext,
  personId: string,
  channel: ConsentChannel,
  purpose: string | null,
): Promise<void> {
  const latest = await partyDb(tx)
    .selectFrom('party.consent')
    .select(['purpose', 'state', 'privacy_notice_version'])
    .distinctOn('purpose')
    .where('person_id', '=', personId)
    .where('channel', '=', channel)
    .$if(purpose !== null, (query) => query.where('purpose', '=', purpose ?? ''))
    .orderBy('purpose')
    .orderBy('recorded_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  for (const agreed of latest.filter(({ state }) => state === 'given')) {
    const row = await partyDb(tx)
      .insertInto('party.consent')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        person_id: personId,
        purpose: agreed.purpose,
        channel,
        state: 'withdrawn',
        privacy_notice_version: agreed.privacy_notice_version,
        source: 'staff',
        recorded_by: membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await audit.record({
      action: 'party.consent.recorded',
      entityId: row.id,
      changes: fields('party.consent', ['purpose', 'channel', 'state', 'source']),
    });
  }
}

/** Records the stop on each channel it is not already in force on. The person must be open to change. */
export async function recordStop(
  tx: Tx,
  context: StopContext,
  personId: string,
  { reason, purpose, channels }: ContactStopInput,
  hashAddress: HashAddress,
): Promise<void> {
  const { audit, membership } = context;
  const recipient = await emailRecipient(tx, personId);
  for (const channel of new Set(channels)) {
    if (await stoppedAlready(tx, personId, channel, purpose)) continue;
    // Only an address by email is kept as a hash: no other channel is sent to from here.
    const hashed =
      channel === 'email' && recipient !== null
        ? hashAddress(recipient.tenantId, recipient.address)
        : null;
    const stop = await stopDb(tx)
      .insertInto('party.suppression')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        person_id: personId,
        channel,
        purpose,
        reason,
        source: 'staff',
        address_hash: hashed?.hash ?? null,
        hash_key_version: hashed?.keyVersion ?? null,
        recorded_by: membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await audit.record({
      action: 'party.suppression.added',
      entityId: stop.id,
      changes: fields('party.suppression', [
        'channel',
        'purpose',
        'reason',
        'source',
        ...(hashed === null ? [] : ['address_hash']),
      ]),
    });

    await endConsent(tx, context, personId, channel, purpose);
  }
}

/**
 * After a merge is undone, gives both records every stop, and every consent
 * withdrawn, that either was given while they were one: nobody can say now
 * which of the two asked. What the person agreed to again from their account
 * since is left agreed. What was on a record before the merge stays its own.
 */
export async function shareStopsSince(
  tx: Tx,
  context: StopContext,
  personIds: readonly [string, string],
  since: Date,
  hashAddress: HashAddress,
): Promise<void> {
  const people = [
    ...(await partyMergeSet(tx, personIds[0])),
    ...(await partyMergeSet(tx, personIds[1])),
  ];
  const stops = await stopDb(tx)
    .selectFrom('party.suppression')
    .select(['purpose', 'channel', 'reason', 'recorded_at'])
    .where('person_id', 'in', people)
    .where('reason', '<>', 'bounced')
    .where('recorded_at', '>', since)
    .orderBy('recorded_at')
    .orderBy('id')
    .execute();
  const choices = await partyDb(tx)
    .selectFrom('party.consent')
    .select(['purpose', 'channel', 'state', 'source', 'recorded_at'])
    .where('person_id', 'in', people)
    .where('recorded_at', '>', since)
    .orderBy('recorded_at')
    .orderBy('id')
    .execute();

  const every = (await consentPurposesIn(tx)).map(({ key }) => key);
  for (const stop of stops) {
    const channel = stop.channel as ConsentChannel;
    const agreed = new Set(
      choices
        .filter(
          (choice) =>
            choice.channel === channel &&
            choice.state === 'given' &&
            choice.source === 'portal' &&
            choice.recorded_at > stop.recorded_at,
        )
        .map(({ purpose }) => purpose),
    );
    // A stop for all marketing that they have since agreed to part of is a stop for the rest.
    const purposes = stop.purpose === null ? (agreed.size === 0 ? [null] : every) : [stop.purpose];
    for (const purpose of purposes) {
      if (purpose !== null && agreed.has(purpose)) continue;
      const reason =
        stop.reason === 'fps_request' && purpose === null ? 'fps_request' : 'staff_entry';
      for (const personId of personIds) {
        await recordStop(
          tx,
          context,
          personId,
          { reason, purpose, channels: [channel] },
          hashAddress,
        );
      }
    }
  }

  const latest = new Map(choices.map((choice) => [`${choice.purpose}:${choice.channel}`, choice]));
  for (const { purpose, channel, state } of latest.values()) {
    if (state !== 'withdrawn') continue;
    for (const personId of personIds) await endConsent(tx, context, personId, channel, purpose);
  }
}

/** Everything somebody who objects to direct marketing asks for (UK GDPR Article 21): all of it, on every channel. */
export const ALL_MARKETING = {
  reason: 'staff_entry',
  purpose: null,
  channels: ['email', 'sms', 'phone', 'post'],
} as const satisfies ContactStopInput;
