// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page a grant applicant's referee answers on (ADR 0117). Nobody is
// signed in: the key in the request's body names a tenant, which is a claim
// and nothing more until the key's hash is found there under row-level
// security. A tenant without grants switched on reads as no page.

import { publicApplicantReferenceRoutes as routes } from '@pixel-scientists/grants/contracts';
import { applicantRefereeHandlers } from '@pixel-scientists/grants/server';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { readCredential } from '../modules/connect-secrets.ts';
import { switchedOn } from '../modules/switched-on.ts';
import type { ModuleDependencies } from '../modules/types.ts';
import { route, type Route } from '../routes/register.ts';

type Page = ReturnType<typeof applicantRefereeHandlers>;

export function applicantReferencePublicRoutes({
  database,
  platform,
}: Pick<ModuleDependencies, 'database' | 'platform'>): Route[] {
  const asReferee = async <T>(
    key: string,
    requestId: string,
    work: (page: Page, tx: TenantTransaction, keyHash: Buffer) => Promise<T>,
  ): Promise<T> => {
    const credential = readCredential('applicantReference', key);
    if (credential === null) throw platform.notFound();
    return database.inTenant(trustedTenantId(credential.tenantId), async (tx) => {
      if (!(await switchedOn(tx, 'grants'))) throw platform.notFound();
      const page = applicantRefereeHandlers({
        notFound: platform.notFound,
        refuse: platform.refuse,
        record: (trx, event) => recordAudit(trx, { kind: 'system', requestId }, event),
      });
      return work(page, tx, credential.hash);
    });
  };
  return [
    route(routes.readApplicantRefereePage, ({ context, input: { body } }) =>
      asReferee(body.key, context.requestId, (page, tx, keyHash) => page.readPage(tx, keyHash)),
    ),
    route(
      routes.giveApplicantReference,
      ({ context, input: { body } }) =>
        asReferee(body.key, context.requestId, async (page, tx, keyHash) => {
          await page.give(tx, keyHash, body.answers);
          return { given: true as const };
        }),
      // Every answer at its longest, in any script.
      { bodyLimit: 400_000 },
    ),
    route(routes.declineApplicantReference, ({ context, input: { body } }) =>
      asReferee(body.key, context.requestId, async (page, tx, keyHash) => {
        await page.decline(tx, keyHash);
        return { declined: true as const };
      }),
    ),
  ];
}
