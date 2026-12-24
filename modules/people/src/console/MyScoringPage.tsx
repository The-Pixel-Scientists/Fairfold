// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the reader has been asked to score: each job and step they are on the
// panel for, with who is left.

import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Panel,
  Tag,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { count, None } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { formatInstant } from '../contracts/index.ts';
import type { MyScoring } from '../contracts/index.ts';
import { loadMyScoring } from './loaders.ts';
import { Gate } from './Page.tsx';
import { scorePath } from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { candidateName, standingWords, stepWords } from './words.ts';

function Job({ scoring }: { scoring: MyScoring }) {
  const timeZone = useTenantTimeZone();
  const [now] = useState(() => Date.now());
  const left = scoring.candidates.filter(
    ({ standing }) => standing === 'to_do' || standing === 'started',
  ).length;
  const enough = scoring.candidates.some(({ standing }) => standing === 'enough');
  return (
    <Panel title={`${scoring.vacancy.name}: ${stepWords[scoring.step].toLowerCase()}`}>
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted">
          {[
            left === 0
              ? enough
                ? 'Nobody here is waiting for your scores.'
                : 'You have scored everyone here so far.'
              : `${count(left)} of ${count(scoring.candidates.length)} left to score.`,
            ...(enough
              ? [
                  'Some have as many scores as the job asks for, so yours are welcome but not needed.',
                ]
              : []),
            ...(scoring.blind ? ['Names are hidden until shortlisting is finished.'] : []),
            ...(scoring.step === 'sift' && scoring.closesAt !== null
              ? [
                  `Applications ${Date.parse(scoring.closesAt) > now ? 'close' : 'closed'} ${formatInstant(scoring.closesAt, timeZone)}.`,
                ]
              : []),
          ].join(' ')}
        </p>
        <DataTable
          caption={`Candidates for ${scoring.vacancy.name}, ${stepWords[scoring.step].toLowerCase()}`}
          captionHidden
          columns={[
            {
              key: 'who',
              header: 'Candidate',
              rowHeader: true,
              cell: (row) => <Link to={scorePath(row.id, scoring.step)}>{candidateName(row)}</Link>,
            },
            ...(scoring.step === 'interview'
              ? [
                  {
                    key: 'when',
                    header: 'Interview',
                    cell: (row: MyScoring['candidates'][number]) =>
                      row.startsAt === null ? (
                        <None words="No time yet" />
                      ) : (
                        formatInstant(row.startsAt, timeZone)
                      ),
                  },
                ]
              : []),
            {
              key: 'standing',
              header: 'Your scores',
              cell: (row) => (
                <Tag tone={standingWords[row.standing].tone}>
                  {standingWords[row.standing].label}
                </Tag>
              ),
            },
          ]}
          rows={scoring.candidates}
          rowKey={(row) => row.id}
          empty={<p className="text-body text-muted">Nobody to score yet.</p>}
        />
      </div>
    </Panel>
  );
}

function Body() {
  const { state, retry } = useLoad(loadMyScoring);
  return (
    <WhenLoaded state={state} label="Loading what you have to score" retry={retry}>
      {({ scoring }) =>
        scoring.length === 0 ? (
          <EmptyState title="Nothing for you to score">
            <p>
              Jobs appear here when you are on the panel and someone is there to shortlist or
              interview.
            </p>
          </EmptyState>
        ) : (
          <div className="flex flex-col gap-stack">
            {scoring.map((one) => (
              <Job key={`${one.vacancy.id} ${one.step}`} scoring={one} />
            ))}
          </div>
        )
      }
    </WhenLoaded>
  );
}

export default function MyScoringPage() {
  return (
    <Gate permission="people.panel.score" title="Candidates to score">
      <PageHeader
        title="Candidates to score"
        description="The jobs you are on the panel for. Score on your own first: you see what others gave once you send yours."
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
