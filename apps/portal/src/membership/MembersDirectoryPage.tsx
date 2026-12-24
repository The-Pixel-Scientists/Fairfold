// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The members' directory, for a member who is signed in.

import { getMyMemberships, searchMembersDirectory } from '@pixel-scientists/membership/contracts';
import { EmptyState, Link, buttonClassName } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';
import { OwnScreen } from '../own/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { MY_MEMBERSHIP_PATH } from '../paths.ts';
import { Directory } from './Directory.tsx';
import type { SearchDirectory } from './Directory.tsx';
import { MemberPage } from './parts.tsx';

const readMine = () => callApi(getMyMemberships, {});
const search: SearchDirectory = (query) => callApi(searchMembersDirectory, { body: query });

function Members() {
  const { read, retry } = useRead(readMine);
  return (
    <MemberPage
      title="Find a member"
      intro={<p>These members chose to be listed here. You choose what it says about you.</p>}
      read={read}
      retry={retry}
    >
      {({ canSearchDirectory }) =>
        canSearchDirectory ? (
          <Directory search={search} />
        ) : (
          <EmptyState
            title="The directory is for members who are up to date"
            action={
              <Link
                to={MY_MEMBERSHIP_PATH}
                className={buttonClassName('primary', 'w-full sm:w-auto')}
              >
                See your membership
              </Link>
            }
          >
            <p>Once your membership is up to date, you can look for other members here.</p>
          </EmptyState>
        )
      }
    </MemberPage>
  );
}

export default function MembersDirectoryPage() {
  return (
    <OwnScreen>
      <Members />
    </OwnScreen>
  );
}
