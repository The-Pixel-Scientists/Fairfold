// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { standaloneLink } from '../links.ts';
import { useRead } from '../party/useRead.ts';
import { WHAT_WE_FUND_PATH } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { readFunding } from './reads.ts';

const EVERY = { search: '', programme: '', year: '', page: 1 };

/** The way to the funder's page of what it funds, once it has published one. */
export function FundingLink() {
  const slug = useTenantSlug();
  const { read } = useRead(useCallback(() => readFunding(slug, EVERY), [slug]));
  if (read.status !== 'ready' || read.data.page === null) return null;
  return (
    <Link to={WHAT_WE_FUND_PATH} className={standaloneLink}>
      {read.data.page.heading}
    </Link>
  );
}
