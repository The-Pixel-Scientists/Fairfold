// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A referee's link and its email, for Recruitment (ADR 0095) and for a grant
// applicant (ADR 0117). A module's server code does no cryptography and sends
// no email of its own (ADR 0016), so both are handed to it here. The key goes
// in the part of an address no server is sent.

import type { TenantTransaction } from '../database.ts';
import { ApiError } from '../problems.ts';
import { makeCredential } from './connect-secrets.ts';
import type { ModuleDependencies } from './types.ts';

type TenantRow = { 'app.tenant': { id: string; slug: string; name: string } };
type RefereeKind = 'reference' | 'applicantReference';

/** Links to the portal page at `page`, each with a key of this kind. */
export const refereeLinks = (
  mail: ModuleDependencies['mail'],
  kind: RefereeKind,
  page: string,
) => ({
  async newLink(tx: TenantTransaction) {
    const { id, slug, name } = await tx
      .$extendTables<TenantRow>()
      .selectFrom('app.tenant')
      .select(['id', 'slug', 'name'])
      .executeTakeFirstOrThrow();
    const { value, hash } = makeCredential(kind, id);
    return {
      hash,
      address: `${mail.portalOrigin}/${encodeURIComponent(slug)}/${page}#token=${value}`,
      organisation: name,
    };
  },
  async send(to: string, email: { subject: string; text: string }, requestId: string) {
    const sent = await mail.sender.send({ to, ...email, requestId });
    if (!sent.sent) {
      throw new ApiError(503, 'The email could not be sent. Try again in a few minutes.', {
        reason: sent.code,
      });
    }
  },
});
