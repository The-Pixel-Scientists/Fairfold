// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One open volunteering role, for anyone, before signing in: `/volunteer/:roleId`.

import { formatDay, getPublicVolunteerRole } from '@pixel-scientists/volunteers/contracts';
import { Link, buttonLook, useParams, useSession } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { PageTitle, Paragraphs } from '../apply/parts.tsx';
import { withQuery } from '../auth/redirects.ts';
import { PublicRead } from '../browse/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import {
  SIGN_IN_PATH,
  SIGN_UP_PATH,
  VOLUNTEER_ROLES_PATH,
  volunteerApplyPath,
  volunteerRolePath,
} from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { homeCrumb } from '../party/parts.tsx';

const crumbs = [homeCrumb, { label: 'Volunteer', to: VOLUNTEER_ROLES_PATH }];

/** Apply, or sign in first and come back to apply. */
function Actions({ roleId }: { roleId: string }) {
  const { state } = useSession();
  if (state.status === 'ready') {
    return (
      <div>
        <Link to={volunteerApplyPath(roleId)} {...buttonLook('primary', 'w-full sm:w-auto')}>
          Apply for this role
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      <Link
        to={withQuery(SIGN_IN_PATH, volunteerApplyPath(roleId))}
        {...buttonLook('primary', 'w-full sm:w-auto')}
      >
        Sign in to apply
      </Link>
      <Link
        to={withQuery(SIGN_UP_PATH, volunteerRolePath(roleId))}
        {...buttonLook('secondary', 'w-full sm:w-auto')}
      >
        Create an account
      </Link>
    </div>
  );
}

export default function OpenRolePage() {
  const slug = useTenantSlug();
  const { roleId = '' } = useParams();
  const readRole = useCallback(
    () => callApi(getPublicVolunteerRole, { params: { slug, roleId } }, { anonymous: true }),
    [slug, roleId],
  );
  const { read, retry } = useRead(readRole);
  return (
    <PublicRead
      title="Volunteering role"
      breadcrumbs={crumbs}
      read={read}
      retry={retry}
      gone={{
        text: 'This volunteering role is not open now. It may have closed.',
        to: VOLUNTEER_ROLES_PATH,
        link: 'See the volunteer roles open now',
      }}
    >
      {(role) => {
        const facts = [
          { term: 'Where', words: role.place },
          { term: 'How much time', words: role.commitment },
          { term: 'Apply by', words: role.closesOn === null ? '' : formatDay(role.closesOn) },
        ].filter(({ words }) => words !== '');
        return (
          <>
            <PageTitle title={role.title} />
            <PageIntro title={role.title} breadcrumbs={[...crumbs, { label: role.title }]}>
              <p>{role.summary}</p>
            </PageIntro>
            {facts.length > 0 && (
              <dl className="flex flex-col gap-4 border-y border-divider py-6">
                {facts.map(({ term, words }) => (
                  <div key={term} className="flex flex-col gap-0.5">
                    <dt className="text-sm font-medium text-muted">{term}</dt>
                    <dd className="text-body text-ink [overflow-wrap:anywhere]">{words}</dd>
                  </div>
                ))}
              </dl>
            )}
            {role.description !== '' && (
              <div className="flex flex-col gap-4">
                <Paragraphs text={role.description} />
              </div>
            )}
            <Actions roleId={role.id} />
          </>
        );
      }}
    </PublicRead>
  );
}
