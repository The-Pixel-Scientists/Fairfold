// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fundraising is told about the rest of the organisation (ADR 0016,
// ADR 0075), and the job that emails a thank-you. Supporters are the shared
// record's own people and organisations, read through the party module's
// server, and a new one is added there under the same permission as in the
// address book. Consent is the organisation's own purposes, recorded and
// kept where it always was. Funds come from Fund Accounting while it is
// switched on.

import { randomUUID } from 'node:crypto';

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { funderDays, funderToday } from '@pixel-scientists/db';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { sumSentToAccounts } from '@pixel-scientists/finance/server';
import type { SupporterName } from '@pixel-scientists/fundraising/contracts';
import {
  sendLetter,
  type ContactPerson,
  type FundraisingDependencies,
} from '@pixel-scientists/fundraising/server';
import { namedFunds } from '@pixel-scientists/funds/server';
import {
  applicantsMatching,
  consentAnswers,
  consentPurposesIn,
  contactsOfEach,
  givenNames,
  mayContactEach,
  organisationNames,
  organisationsByName,
  peopleByEmail,
  peopleByIds,
  peopleByName,
} from '@pixel-scientists/party/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { credentialKeys, sealCredential } from '../platform/credentials.ts';
import { memberNames } from '../platform/members/names.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { newPeople } from './new-people.ts';
import { switchedOn } from './switched-on.ts';
import { transactionalSender } from './transactional-email.ts';
import type { ModuleDependencies } from './types.ts';

/** One thank-you (migration 0446): the letter's id and nothing else. */
export const letterEmailQueue = defineQueue(
  'fundraising.letter_email',
  'tenant',
  z.strictObject({ letterId: idSchema }),
);

/** How many ids one query takes: PostgreSQL allows 65,535 values, and a list of donors can be longer. */
const IDS_AT_ONCE = 10_000;

const supporters: FundraisingDependencies['supporters'] = async (tx, partyIds) => {
  const ids = [...new Set(partyIds)];
  const organisations = new Map<string, string>();
  const people = new Map<string, { name: string | null; current: boolean }>();
  for (let start = 0; start < ids.length; start += IDS_AT_ONCE) {
    const some = ids.slice(start, start + IDS_AT_ONCE);
    for (const [id, name] of await organisationNames(tx, some)) organisations.set(id, name);
    const others = some.filter((id) => !organisations.has(id));
    for (const [id, person] of await peopleByIds(tx, others)) people.set(id, person);
  }
  return new Map<string, SupporterName>([
    ...[...organisations].map(
      ([id, name]) => [id, { id, name, kind: 'organisation' as const }] as const,
    ),
    ...[...people].flatMap(([id, { name, current }]) =>
      current ? [[id, { id, name: name ?? '', kind: 'person' as const }] as const] : [],
    ),
  ]);
};

/** Everyone with one of these names, whether a person or an organisation. */
const byName: FundraisingDependencies['byName'] = async (tx, names) => {
  const found = new Map<string, readonly string[]>(await organisationsByName(tx, names));
  for (const [name, ids] of await peopleByName(tx, names)) {
    found.set(name, [...(found.get(name) ?? []), ...ids]);
  }
  return found;
};

async function contactPeople(
  tx: TenantTransaction,
  supporterIds: readonly string[],
): Promise<ReadonlyMap<string, readonly ContactPerson[]>> {
  const contacts = await contactsOfEach(tx, supporterIds);
  const people = await peopleByIds(tx, [...supporterIds, ...[...contacts.values()].flat()]);
  const current = [...people].flatMap(([id, person]) => (person.current ? [id] : []));
  const allowed = await mayContactEach(tx, {
    personIds: current,
    channel: 'email',
    message: { kind: 'transactional' },
  });
  const known = new Map(
    current.map((id) => [
      id,
      { id, name: people.get(id)?.name ?? '', canEmail: allowed.get(id)?.allowed === true },
    ]),
  );
  return new Map(
    supporterIds.map((id) => [
      id,
      // A supporter who is a person is written to directly.
      [id, ...(contacts.get(id) ?? [])]
        .flatMap((personId) => known.get(personId) ?? [])
        .toSorted((a, b) => a.name.localeCompare(b.name, LANGUAGE)),
    ]),
  );
}

/** One read of a payment service (migration 0505). */
export const paymentReadQueue = defineQueue(
  'fundraising.payment_read',
  'tenant',
  z.strictObject({ sourceId: idSchema, tries: z.int().min(0).max(100) }),
);

export const paymentKeyPlace = ({
  tenantId,
  sourceId,
}: {
  readonly tenantId: string;
  readonly sourceId: string;
}) => ({ table: 'fundraising.payment_source', rowId: sourceId, tenantId });

/** What payment services' keys are sealed under, for this purpose alone; none where the server has no secret. */
export const paymentKeys = ({ settings }: Pick<ModuleDependencies, 'settings'>) =>
  settings.connect === undefined
    ? undefined
    : credentialKeys(settings.connect.secret, 'tps-fundraising-payment-source-credential');

export function fundraisingDependencies({
  platform,
  jobs,
  settings,
  demo,
}: Pick<ModuleDependencies, 'platform' | 'jobs' | 'settings' | 'demo'>): FundraisingDependencies {
  const keys = paymentKeys({ settings });
  const people = newPeople(platform);
  return {
    notFound: platform.notFound,
    refuse: platform.refuse,
    supporters,
    greetings: givenNames,
    search: applicantsMatching,
    byEmail: peopleByEmail,
    byName,
    mayAddPeople: people.mayAdd,
    addPerson: people.add,
    people: contactPeople,
    async queueLetter(tx, context, letterId) {
      await sendJob(
        tx,
        letterEmailQueue,
        { letterId },
        { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
        { singletonOn: ['letterId'] },
      );
    },
    purposes: async (tx) =>
      (await consentPurposesIn(tx)).map(({ key, label, archived }) => ({ key, label, archived })),
    consents: consentAnswers,
    memberNames,
    staff: (tx) => platform.membersWith(tx, 'fundraising.records.read'),
    funds: async (tx) => ((await switchedOn(tx, 'funds')) ? namedFunds(tx) : []),
    sentToAccounts: sumSentToAccounts,
    today: funderToday,
    dayOf: funderDays,
    ...(keys === undefined
      ? {}
      : { sealKey: (place, secret) => sealCredential(keys, paymentKeyPlace(place), secret) }),
    demo,
    async queueRead(tx, context, sourceId) {
      await sendJob(
        tx,
        paymentReadQueue,
        { sourceId, tries: 0 },
        { sender: jobs, requestId: context.requestId, causingUserId: context.membership.id },
      );
    },
    newId: randomUUID,
  };
}

export function letterEmailJob(deps: ModuleDependencies): ModuleJob {
  const send = transactionalSender(deps, 'A thank-you was not sent');
  return {
    queue: letterEmailQueue,
    handler: async (trx, job) => {
      const payload = letterEmailQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await sendLetter(
        trx,
        {
          send,
          audit: (event) =>
            recordAudit(
              trx,
              { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
              event,
            ),
        },
        payload.data.letterId,
        job.context.requestId,
      );
      if (outcome === 'missing') throw new JobError('not_found');
    },
  };
}
