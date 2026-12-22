// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the job pages share: the facts of an advert, the frame of someone's own
// pages.

import { formatInstant, formatSalary } from '@pixel-scientists/people/contracts';
import type { PublicJob } from '@pixel-scientists/people/contracts';
import type { BreadcrumbItem } from '@pixel-scientists/ui';

import { startCrumb } from '../own/parts.tsx';
import { ReadPage } from '../party/parts.tsx';
import type { ReadPageProps } from '../party/parts.tsx';
import { JOB_APPLICATIONS_PATH } from '../paths.ts';

export const applicationsCrumb: BreadcrumbItem = {
  label: 'Job applications',
  to: JOB_APPLICATIONS_PATH,
};

/** One of the pages about the person's own applications. The list sits above the rest. */
export function JobPageFrame<T>({
  top = false,
  ...page
}: Omit<ReadPageProps<T>, 'breadcrumbs'> & { top?: boolean }) {
  return (
    <ReadPage
      {...page}
      breadcrumbs={[startCrumb, ...(top ? [] : [applicationsCrumb]), { label: page.title }]}
    />
  );
}

export interface Fact {
  term: string;
  words: string;
}

/** An advert's facts, in the order people look for them. One the job does not give is left out. */
export function factsOf(job: PublicJob, timeZone: string): Fact[] {
  const pay = [
    job.currency === null ? '' : formatSalary({ ...job, currency: job.currency }),
    job.salaryNote,
  ];
  return [
    { term: 'Pay', words: pay.filter((text) => text !== '').join('. ') },
    { term: 'Where', words: job.place },
    { term: 'Hours', words: job.hours },
    { term: 'Contract', words: job.contract },
    { term: 'Number of posts', words: job.posts > 1 ? String(job.posts) : '' },
    {
      term: 'Apply by',
      words: job.closesAt === null ? '' : formatInstant(job.closesAt, timeZone),
    },
  ].filter(({ words }) => words !== '');
}

export function Facts({ facts, className }: { facts: readonly Fact[]; className: string }) {
  if (facts.length === 0) return null;
  return (
    <dl className={className}>
      {facts.map(({ term, words }) => (
        <div key={term} className="flex flex-col gap-0.5">
          <dt className="text-sm font-medium text-muted">{term}</dt>
          <dd className="text-body text-ink [overflow-wrap:anywhere]">{words}</dd>
        </div>
      ))}
    </dl>
  );
}
