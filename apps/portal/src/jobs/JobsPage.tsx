// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The jobs an organisation is advertising, for anyone, before signing in:
// `/jobs`.

import { holdsWords } from '@pixel-scientists/domain/platform';
import { listPublicJobs } from '@pixel-scientists/people/contracts';
import type { PublicJob, PublicJobList } from '@pixel-scientists/people/contracts';
import { EmptyState, FormField, Input, Link, buttonLook } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { Paragraphs } from '../apply/parts.tsx';
import { PublicRead } from '../browse/parts.tsx';
import { useFunderName } from '../funder.tsx';
import { Card, Facts } from '../own/parts.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { jobPath } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { homeCrumb } from '../party/parts.tsx';
import { factsOf } from './parts.tsx';

const TITLE = 'Jobs';
const breadcrumbs = [homeCrumb, { label: TITLE }];

const NONE: PublicJobList = { intro: '', timeZone: 'Europe/London', jobs: [] };

/** Enough jobs that looking through them all takes a while. */
const MANY = 8;

/** Matched as every search box matches (#725): either apostrophe or dash, with or without accents. */
const matches = (job: PublicJob, wanted: string): boolean =>
  holdsWords(wanted, job.title, job.reference, job.summary, job.place, job.hours, job.contract);

function Job({ job, timeZone }: { job: PublicJob; timeZone: string }) {
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {job.title}
        </h2>
        <p className="max-w-prose text-body text-ink">{job.summary}</p>
      </div>
      <Facts
        facts={factsOf(job, timeZone)}
        className="flex flex-col gap-2 sm:grid sm:grid-cols-2 sm:gap-x-6"
      />
      <div className="border-t border-divider pt-4">
        <Link to={jobPath(job.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Read more <span className="sr-only">about {job.title}</span>
        </Link>
      </div>
    </Card>
  );
}

function Jobs({ jobs, timeZone }: Pick<PublicJobList, 'jobs' | 'timeZone'>) {
  const [search, setSearch] = useState('');
  const wanted = search.trim();
  const shown = wanted === '' ? jobs : jobs.filter((job) => matches(job, wanted));
  if (jobs.length === 0) {
    return (
      <EmptyState title="No jobs are being advertised now">
        <p>New jobs appear on this page as soon as they open.</p>
      </EmptyState>
    );
  }
  return (
    <>
      {jobs.length > MANY && (
        <div className="flex max-w-prose flex-col gap-2">
          <FormField id="job-search" label="Find a job" hint="Such as a place or a kind of work.">
            <Input
              type="search"
              autoComplete="off"
              value={search}
              onChange={(event) => {
                setSearch(event.currentTarget.value);
              }}
            />
          </FormField>
          <p role="status" className="text-body text-muted">
            {wanted === ''
              ? `${String(jobs.length)} jobs`
              : `${String(shown.length)} of ${String(jobs.length)} jobs`}
          </p>
        </div>
      )}
      <ul role="list" className="flex flex-col gap-4">
        {shown.map((job) => (
          <Job key={job.id} job={job} timeZone={timeZone} />
        ))}
      </ul>
    </>
  );
}

/** The open jobs, in the order the API sends them: soonest to close first. */
export default function JobsPage() {
  const slug = useTenantSlug();
  const funder = useFunderName();
  const readJobs = useCallback(
    () => callApi(listPublicJobs, { params: { slug } }, { anonymous: true }),
    [slug],
  );
  const { read, retry } = useRead(readJobs);

  return (
    <PublicRead title={TITLE} breadcrumbs={breadcrumbs} read={read} retry={retry} none={NONE}>
      {({ intro, jobs, timeZone }) => (
        <>
          <PageIntro title={TITLE} breadcrumbs={breadcrumbs}>
            {intro !== '' && <Paragraphs text={intro} />}
            {intro === '' && jobs.length > 0 && (
              <p>These are the jobs {funder ?? 'the organisation'} is taking applications for.</p>
            )}
          </PageIntro>
          <Jobs jobs={jobs} timeZone={timeZone} />
        </>
      )}
    </PublicRead>
  );
}
