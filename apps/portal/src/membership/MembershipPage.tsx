// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What membership of an organisation is and costs, for anyone, before
// signing in: `/membership`.

import { getPublicMembership } from '@pixel-scientists/membership/contracts';
import type { PublicGrade } from '@pixel-scientists/membership/contracts';
import { EmptyState, Link, buttonClassName } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { Paragraphs } from '../apply/parts.tsx';
import { PublicRead } from '../browse/parts.tsx';
import { useFunderName } from '../funder.tsx';
import { standaloneLink } from '../links.ts';
import { Card, Facts, startCrumb } from '../own/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { MY_MEMBERSHIP_PATH, PUBLIC_DIRECTORY_PATH, membershipJoinPath } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { priceWords } from './parts.tsx';

const TITLE = 'Membership';
const breadcrumbs = [startCrumb, { label: TITLE }];

const whoWords: Readonly<Record<PublicGrade['who'], string>> = {
  person: 'People',
  organisation: 'Organisations',
  either: 'People and organisations',
};

function Grade({ grade, currency }: { grade: PublicGrade; currency: string }) {
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {grade.name}
        </h2>
        <p className="text-body font-medium text-ink">{priceWords(grade, currency)}</p>
        {grade.summary !== '' && <p className="max-w-prose text-body text-ink">{grade.summary}</p>}
      </div>
      <Facts
        facts={[
          { term: 'For', words: whoWords[grade.who] },
          { term: 'Letters after your name', words: grade.postNominals },
        ].filter(({ words }) => words !== '')}
        className="flex flex-col gap-2 sm:grid sm:grid-cols-2 sm:gap-x-6"
      />
      {grade.criteria !== '' && (
        <div className="flex flex-col gap-2">
          <h3 className="text-body font-semibold text-ink">Who can join</h3>
          <Paragraphs text={grade.criteria} />
        </div>
      )}
      <div className="border-t border-divider pt-4">
        <Link
          to={membershipJoinPath(grade.id)}
          className={buttonClassName('primary', 'w-full sm:w-auto')}
        >
          Join <span className="sr-only">as {grade.name}</span>
        </Link>
      </div>
    </Card>
  );
}

export default function MembershipPage() {
  const slug = useTenantSlug();
  const funder = useFunderName();
  const readGrades = useCallback(
    () => callApi(getPublicMembership, { params: { slug } }, { anonymous: true }),
    [slug],
  );
  const { read, retry } = useRead(readGrades);
  return (
    <PublicRead title={TITLE} breadcrumbs={breadcrumbs} read={read} retry={retry}>
      {({ intro, currency, grades, directory }) => (
        <>
          <PageIntro title={TITLE} breadcrumbs={breadcrumbs}>
            {intro === '' ? (
              <p>{`These are the ways to join ${funder ?? 'the organisation'}, and what each costs.`}</p>
            ) : (
              <Paragraphs text={intro} />
            )}
          </PageIntro>
          <div className="flex flex-col">
            <Link to={MY_MEMBERSHIP_PATH} className={standaloneLink}>
              Already a member? See your membership
            </Link>
            {directory && (
              <Link to={PUBLIC_DIRECTORY_PATH} className={standaloneLink}>
                Find a member
              </Link>
            )}
          </div>
          {grades.length === 0 ? (
            <EmptyState title="Nobody can join online at the moment">
              <p>{`Contact ${funder ?? 'the organisation'} to ask about joining.`}</p>
            </EmptyState>
          ) : (
            <ul role="list" className="flex flex-col gap-4">
              {grades.map((grade) => (
                <Grade key={grade.id} grade={grade} currency={currency} />
              ))}
            </ul>
          )}
        </>
      )}
    </PublicRead>
  );
}
