// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One advert, for anyone, before signing in: `/jobs/:vacancyId`.

import { listPublicJobs } from '@pixel-scientists/people/contracts';
import type { PublicJob } from '@pixel-scientists/people/contracts';
import { ProblemError } from '@pixel-scientists/domain/api';
import { Link, buttonLook, useParams, useSession } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { Block, PageTitle, Paragraphs } from '../apply/parts.tsx';
import { withQuery } from '../auth/redirects.ts';
import { PublicRead } from '../browse/parts.tsx';
import { Facts } from '../own/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { JOBS_PATH, SIGN_IN_PATH, SIGN_UP_PATH, jobApplyPath, jobPath } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { homeCrumb } from '../party/parts.tsx';
import { factsOf } from './parts.tsx';

const crumbs = [homeCrumb, { label: 'Jobs', to: JOBS_PATH }];

/** Apply, or sign in first and come back to apply. */
function Actions({ vacancyId }: { vacancyId: string }) {
  const { state } = useSession();
  if (state.status === 'ready') {
    return (
      <div>
        <Link to={jobApplyPath(vacancyId)} {...buttonLook('primary', 'w-full sm:w-auto')}>
          Apply for this job
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      <Link
        to={withQuery(SIGN_IN_PATH, jobApplyPath(vacancyId))}
        {...buttonLook('primary', 'w-full sm:w-auto')}
      >
        Sign in to apply
      </Link>
      <Link
        to={withQuery(SIGN_UP_PATH, jobPath(vacancyId))}
        {...buttonLook('secondary', 'w-full sm:w-auto')}
      >
        Create an account
      </Link>
    </div>
  );
}

function Points({ title, points }: { title: string; points: readonly string[] }) {
  if (points.length === 0) return null;
  return (
    <Block title={title}>
      <ul
        role="list"
        className="flex max-w-prose list-disc flex-col gap-2 pl-6 text-body text-ink marker:text-muted"
      >
        {points.map((point) => (
          <li key={point} className="pl-1 [overflow-wrap:anywhere]">
            {point}
          </li>
        ))}
      </ul>
    </Block>
  );
}

export default function JobPage() {
  const slug = useTenantSlug();
  const { vacancyId = '' } = useParams();
  // The list carries every advert in full, so one that has closed is simply not in it.
  const readJob = useCallback(async (): Promise<{ job: PublicJob; timeZone: string }> => {
    const { jobs, timeZone } = await callApi(
      listPublicJobs,
      { params: { slug } },
      { anonymous: true },
    );
    const job = jobs.find(({ id }) => id === vacancyId);
    if (job === undefined) throw new ProblemError(404, 'This job is not being advertised now.');
    return { job, timeZone };
  }, [slug, vacancyId]);
  const { read, retry } = useRead(readJob);

  return (
    <PublicRead
      title="Job"
      breadcrumbs={crumbs}
      read={read}
      retry={retry}
      gone={{
        text: 'This job is not being advertised now. It may have closed.',
        to: JOBS_PATH,
        link: 'See the jobs open now',
      }}
    >
      {({ job, timeZone }) => (
        <>
          <PageTitle title={job.title} />
          <PageIntro title={job.title} breadcrumbs={[...crumbs, { label: job.title }]}>
            <p>{job.summary}</p>
            {job.reference !== '' && <p className="text-muted">{`Reference: ${job.reference}`}</p>}
          </PageIntro>
          <Facts
            facts={factsOf(job, timeZone)}
            className="flex flex-col gap-4 border-y border-divider py-6 sm:grid sm:grid-cols-2 sm:gap-x-6"
          />
          {job.description !== '' && (
            <div className="flex flex-col gap-4">
              <Paragraphs text={job.description} />
            </div>
          )}
          <Points title="What we need you to show" points={job.essential} />
          <Points title="What would also help" points={job.desirable} />
          <Points title="Files we will ask you for" points={job.documents} />
          <Actions vacancyId={job.id} />
        </>
      )}
    </PublicRead>
  );
}
