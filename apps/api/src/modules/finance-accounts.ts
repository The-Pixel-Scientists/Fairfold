// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the accounts package, composed (ADR 0073): what the other
// tools tell it, the seal on its credentials, and the worker's jobs. The
// credentials are sealed under TPS_CONNECT_SECRET, for this purpose alone.
// A server without it links to practice accounts only, and says what to
// set. Every call to a package goes out through the outbound dispatcher
// (ADR 0010).

import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { ACCOUNTS_CONNECTED_PATH } from '@pixel-scientists/finance/contracts';
import {
  linkToCheck,
  openPackages,
  openSignIns,
  workOnLink,
  type AccountsParts,
  type AccountsPlace,
  type AccountsSignInBy,
} from '@pixel-scientists/finance/server';
import { projectUses } from '@pixel-scientists/dca/server';
import { fundParts } from '@pixel-scientists/funds/server';
import { moneyIn } from '@pixel-scientists/fundraising/server';
import { awardFunding, programmeTitles } from '@pixel-scientists/grants/server';
import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import {
  credentialKeys,
  openCredential,
  sealCredential,
  type CredentialKeys,
} from '../platform/credentials.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { dcaDependencies } from './dca-parts.ts';
import { grantsPayments } from './grants-payments.ts';
import { partyLabels } from './party-labels.ts';
import { switchedOn } from './switched-on.ts';
import type { ModuleDependencies } from './types.ts';

/** One piece of work on one link (migration 0424). */
export const accountsWorkQueue = defineQueue(
  'finance.accounts_work',
  'tenant',
  z.strictObject({
    linkId: idSchema,
    task: z.enum(['refresh', 'send', 'check']),
    tries: z.int().min(0).max(100),
  }),
);

/** One tenant's daily look at where its records stand. `slot` is the fan-out job's id. */
export const accountsScanQueue = defineQueue(
  'finance.accounts_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

const placeOf = ({ tenantId, linkId }: AccountsPlace) => ({
  table: 'finance.accounts_link',
  rowId: linkId,
  tenantId,
});

/** A key for each thing kept, so that one is never opened as another. */
const purposes = {
  credential: 'tps-finance-accounts-link-credential',
  signIn: 'tps-finance-accounts-link-sign-in',
  note: 'tps-finance-accounts-link-sign-in-note',
} as const;

const keysFor = (
  { settings }: Pick<ModuleDependencies, 'settings'>,
  purpose: keyof typeof purposes,
) =>
  settings.connect === undefined
    ? undefined
    : credentialKeys(settings.connect.secret, purposes[purpose]);

/** How long a member has to sign in to the package and come back. */
const NOTE_MINUTES = 15;

const noteSchema = z.strictObject({
  member: idSchema,
  after: z.number().nullable(),
  until: z.number(),
});

/**
 * What a member's browser takes to the package and brings back (ADR 0120):
 * who began, after which sign-in, and until when, sealed for their link.
 * Only a note made for this member and this link opens, so an answer that
 * someone else began, or was sent, is not taken. Finishing one spends every
 * note made before it.
 */
export function signInNotes(keys: CredentialKeys, now: () => number) {
  return {
    note(place: AccountsPlace, { memberId, lastAt }: AccountsSignInBy): string {
      const words = JSON.stringify({
        member: memberId,
        after: lastAt?.getTime() ?? null,
        until: now() + NOTE_MINUTES * 60_000,
      });
      const { sealed, keyVersion } = sealCredential(keys, placeOf(place), words);
      return `${String(keyVersion)}.${sealed.toString('base64url')}`;
    },
    isNote(place: AccountsPlace, { memberId, lastAt }: AccountsSignInBy, note: string): boolean {
      const [, version, sealed] = /^([0-9]{1,7})\.([A-Za-z0-9_-]+)$/.exec(note) ?? [];
      if (version === undefined || sealed === undefined) return false;
      try {
        const words = openCredential(
          keys,
          placeOf(place),
          Buffer.from(sealed, 'base64url'),
          Number(version),
        );
        const { member, after, until } = noteSchema.parse(JSON.parse(words));
        return member === memberId && after === (lastAt?.getTime() ?? null) && until >= now();
      } catch {
        return false;
      }
    },
  };
}

type Tables = { 'app.tenant': { id: string; slug: string } };

export function accountsParts(deps: ModuleDependencies): AccountsParts {
  const keys = keysFor(deps, 'credential');
  const signInKeys = keysFor(deps, 'signIn');
  const noteKeys = keysFor(deps, 'note');
  return {
    async awards(tx) {
      if (!(await switchedOn(tx, 'grants'))) return [];
      const awards = await awardFunding(tx, grantsPayments);
      return awards.map((award) => ({
        id: award.id,
        payeeId: award.payeeId,
        awardedOn: award.awardedOn,
        programme: award.programme,
        currency: award.currency,
        liabilityMinor: award.amountMinor - award.contingentMinor,
        contingentMinor: award.contingentMinor,
        instalmentIds: award.flows
          .filter((flow) => flow.state !== 'returned')
          .map((flow) => flow.id),
        repayments: award.flows
          .filter((flow) => flow.state === 'returned')
          .map(({ id, on, amountMinor }) => ({ id, receivedOn: on, amountMinor })),
      }));
    },
    async projects(tx) {
      if (!(await switchedOn(tx, 'dca'))) return [];
      const projects = await projectUses(dcaDependencies(deps.platform), tx);
      return projects.map(({ id, name, amountMinor, flows }) => ({
        id,
        name,
        amountMinor,
        paymentIds: flows.map((flow) => flow.id),
      }));
    },
    income: async (tx, from) => ((await switchedOn(tx, 'fundraising')) ? moneyIn(tx, from) : null),
    programmes: async (tx) => ((await switchedOn(tx, 'grants')) ? programmeTitles(tx) : []),
    funds: async (tx) =>
      (await switchedOn(tx, 'funds'))
        ? fundParts(tx)
        : { funds: [], parts: new Map(), incomeFundId: null },
    seal:
      keys === undefined
        ? undefined
        : (place, secret) => sealCredential(keys, placeOf(place), secret),
    signIn:
      signInKeys === undefined || noteKeys === undefined
        ? undefined
        : {
            seal: (place, words) => sealCredential(signInKeys, placeOf(place), words),
            ...signInNotes(noteKeys, () => Date.now()),
          },
    async returnTo(tx) {
      const { slug } = await tx
        .$extendTables<Tables>()
        .selectFrom('app.tenant')
        .select('slug')
        .where((eb) => eb('id', '=', eb.fn<string>('app.current_tenant_id', [])))
        .executeTakeFirstOrThrow();
      return `${deps.agents.consoleBase}/${slug}${ACCOUNTS_CONNECTED_PATH}`;
    },
    async queue(tx, context, work) {
      await sendJob(tx, accountsWorkQueue, work, {
        sender: deps.jobs,
        requestId: context.requestId,
        causingUserId: context.membership.id,
      });
    },
  };
}

export function accountsJobs(deps: ModuleDependencies): readonly ModuleJob[] {
  const keys = keysFor(deps, 'credential');
  const signInKeys = keysFor(deps, 'signIn');
  const send: typeof fetch = (...args) => deps.outbound.fetch(...args);
  const open = openPackages(send);
  const openSignIn = openSignIns(send);
  return [
    {
      queue: accountsScanQueue,
      handler: async (trx, job) => {
        if (!accountsScanQueue.data.safeParse(job.data).success) {
          throw new JobError('invalid_payload');
        }
        if (!(await switchedOn(trx, 'finance'))) return;
        const linkId = await linkToCheck(trx);
        if (linkId === undefined) return;
        await sendJob(trx, accountsWorkQueue, { linkId, task: 'check', tries: 0 }, job.context);
      },
    },
    {
      queue: accountsWorkQueue,
      handler: async (trx, job) => {
        const payload = accountsWorkQueue.data.safeParse(job.data);
        if (!payload.success) throw new JobError('invalid_payload');
        const next = await workOnLink(
          trx,
          {
            open,
            openSignIn,
            unseal:
              keys === undefined
                ? undefined
                : (place, sealed, keyVersion) =>
                    openCredential(keys, placeOf(place), sealed, keyVersion),
            signIn:
              signInKeys === undefined
                ? undefined
                : {
                    seal: (place, words) => sealCredential(signInKeys, placeOf(place), words),
                    unseal: (place, sealed, keyVersion) =>
                      openCredential(signInKeys, placeOf(place), sealed, keyVersion),
                  },
            names: partyLabels,
            audit: (event) =>
              recordAudit(
                trx,
                { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
                event,
              ),
            now: () => new Date(),
          },
          payload.data,
        );
        if (next === 'missing') throw new JobError('not_found');
        for (const { work, waitSeconds } of next) {
          await sendJob(
            trx,
            accountsWorkQueue,
            work,
            job.context,
            waitSeconds === 0 ? {} : { startAfter: new Date(Date.now() + waitSeconds * 1000) },
          );
        }
      },
    },
  ];
}
