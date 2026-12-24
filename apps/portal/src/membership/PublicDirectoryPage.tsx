// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The members who chose to be found, for anyone, where the organisation
// opens its directory: `/membership/directory`.

import { getPublicMembership, searchPublicDirectory } from '@pixel-scientists/membership/contracts';
import { NotFoundPage } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { PublicRead } from '../browse/parts.tsx';
import { useFunderName } from '../funder.tsx';
import { startCrumb } from '../own/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { MEMBERSHIP_PATH } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { Directory } from './Directory.tsx';
import type { SearchDirectory } from './Directory.tsx';

const TITLE = 'Find a member';
const breadcrumbs = [startCrumb, { label: 'Membership', to: MEMBERSHIP_PATH }, { label: TITLE }];

export default function PublicDirectoryPage() {
  const slug = useTenantSlug();
  const funder = useFunderName();
  const readMembership = useCallback(
    () => callApi(getPublicMembership, { params: { slug } }, { anonymous: true }),
    [slug],
  );
  const { read, retry } = useRead(readMembership);
  const search = useCallback<SearchDirectory>(
    (query) =>
      callApi(searchPublicDirectory, { params: { slug }, body: query }, { anonymous: true }),
    [slug],
  );
  return (
    <PublicRead title={TITLE} breadcrumbs={breadcrumbs} read={read} retry={retry}>
      {({ directory }) =>
        directory ? (
          <>
            <PageIntro title={TITLE} breadcrumbs={breadcrumbs}>
              <p>{`These members of ${funder ?? 'the organisation'} chose to be listed here.`}</p>
            </PageIntro>
            <Directory search={search} />
          </>
        ) : (
          <NotFoundPage />
        )
      }
    </PublicRead>
  );
}
