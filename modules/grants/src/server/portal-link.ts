// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an email sends an applicant. The portal serves every funder from one
// origin, each under its own address, so a link that stops at the origin
// lands on a page that knows no funder. Row-level security keeps the read to
// the tenant of the job or request.

import type { Tx } from './programme/tables.ts';

type Tenant = { 'app.tenant': { slug: string } };

/** The funder's own part of a portal or console, such as `https://apply.example.org/riverside`, with no slash at the end. */
export async function portalBase(tx: Tx, portalOrigin: string): Promise<string> {
  const { slug } = await tx
    .$extendTables<Tenant>()
    .selectFrom('app.tenant')
    .select('slug')
    .executeTakeFirstOrThrow();
  return `${portalOrigin}/${encodeURIComponent(slug)}`;
}

/** The applicant's list of applications, which asks them to sign in first. */
export async function applicationsLink(tx: Tx, portalOrigin: string): Promise<string> {
  return `${await portalBase(tx, portalOrigin)}/applications`;
}
