// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page a grant applicant's referee answers on (ADR 0117). Nobody is
// signed in: the key in the request's body names a tenant, which is a claim
// and nothing more until the key's hash is found there under row-level
// security, in the organisation whose page the link was opened on. A tenant without grants switched on reads as no page.

import { publicApplicantReferenceRoutes as routes } from '@pixel-scientists/grants/contracts';
import { applicantRefereeHandlers } from '@pixel-scientists/grants/server';
import type { RefereeLink } from '@pixel-scientists/grants/server';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { readCredential } from '../modules/connect-secrets.ts';
import { tasksPlatform } from '../platform/tasks/index.ts';
import { switchedOn } from '../modules/switched-on.ts';
import type { ModuleDependencies } from '../modules/types.ts';
import { route, type Route } from '../routes/register.ts';

type Page = ReturnType<typeof applicantRefereeHandlers>;

export function applicantReferencePublicRoutes({
  database,
  platform,
}: Pick<ModuleDependencies, 'database' | 'platform'>): Route[] {
  const asReferee = async <T>(
    { key, openedOn }: { readonly key: string; readonly openedOn: string },
    requestId: string,
    work: (page: Page, tx: TenantTransaction, link: RefereeLink) => Promise<T>,
  ): Promise<T> => {
    const credential = readCredential('applicantReference', key);
    if (credential === null) throw platform.notFound();
    return database.inTenant(trustedTenantId(credential.tenantId), async (tx) => {
      if (!(await switchedOn(tx, 'grants'))) throw platform.notFound();
      const page = applicantRefereeHandlers({
        notFound: platform.notFound,
        refuse: platform.refuse,
        record: (trx, event) => recordAudit(trx, { kind: 'system', requestId }, event),
        tasks: tasksPlatform,
      });
      return work(page, tx, { keyHash: credential.hash, slug: openedOn });
    });
  };
  return [
    route(routes.readApplicantRefereePage, ({ context, input: { body } }) =>
      asReferee(body, context.requestId, (page, tx, link) => page.readPage(tx, link)),
    ),
    route(
      routes.giveApplicantReference,
      ({ context, input: { body } }) =>
        asReferee(body, context.requestId, async (page, tx, link) => {
          await page.give(tx, link, body.answers);
          return { given: true as const };
        }),
      // Every answer at its longest, in any script.
      { bodyLimit: 400_000 },
    ),
    route(routes.declineApplicantReference, ({ context, input: { body } }) =>
      asReferee(body, context.requestId, async (page, tx, link) => {
        await page.decline(tx, link);
        return { declined: true as const };
      }),
    ),
  ];
}
