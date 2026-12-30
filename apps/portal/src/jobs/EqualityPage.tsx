// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring, after a job application is sent: the shared step,
// with this organisation's questions and where the answers go. Staff see
// totals only, and never while they are shortlisting.

import {
  formatInstantDay,
  getEqualityQuestions,
  getMyApplication,
  getMyEqualityAnswers,
  saveMyEqualityAnswers,
  withdrawMyEqualityAnswers,
} from '@pixel-scientists/people/contracts';
import type {
  EqualityAnswer,
  EqualityQuestions,
  MyApplication,
} from '@pixel-scientists/people/contracts';
import { Link, buttonLook, useParams } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { MonitoringFlow } from '../own/MonitoringFlow.tsx';
import type { MonitoringAnswers } from '../own/MonitoringFlow.tsx';
import { OwnScreen } from '../own/parts.tsx';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { jobApplicationPath } from '../paths.ts';
import { homeCrumb } from '../party/parts.tsx';
import { JobPageFrame, applicationsCrumb } from './parts.tsx';

interface Loaded {
  application: MyApplication;
  questions: EqualityQuestions;
  response: EqualityAnswer['response'];
}

const TITLE = 'Equality monitoring';

const promises = [
  'We only use your answers to count totals. Nobody who shortlists or interviews sees them next to your application.',
  'Your answers have no effect on your application or on whether you are offered the job.',
  'They are deleted when the rest of your application is.',
];

function Flow({ application, questions, response }: Loaded) {
  const params = { candidateId: application.id };
  const back = jobApplicationPath(application.id);
  const crumbs = (page?: string) => [
    homeCrumb,
    applicationsCrumb,
    { label: application.job, to: back },
    ...(page === undefined ? [] : [{ label: page }]),
  ];
  const asAnswers = (given: EqualityAnswer['response']): MonitoringAnswers | null =>
    given === null
      ? null
      : {
          definition: given.definition,
          answers: given.answers,
          agreedAt: formatInstantDay(given.consentGivenAt, application.timeZone),
        };
  if (response === null && !questions.open) {
    return (
      <>
        <PageIntro title={TITLE} breadcrumbs={crumbs(TITLE)}>
          <p>These questions are closed, because shortlisting for this job has finished.</p>
        </PageIntro>
        <div>
          <Link to={back} {...buttonLook('primary', 'w-full sm:w-auto')}>
            Back to your application
          </Link>
        </div>
      </>
    );
  }
  return (
    <MonitoringFlow
      definition={questions.definition}
      privacyNoticeVersion={questions.privacyNoticeVersion}
      until="until shortlisting finishes"
      why="Your application has been sent. You can now answer a few questions that help us check our jobs reach everyone."
      promises={promises}
      contact="the organisation"
      response={asAnswers(response)}
      back={back}
      crumbs={crumbs}
      send={async (answers, consent) =>
        asAnswers(
          (
            await callApi(saveMyEqualityAnswers, {
              params,
              body: {
                questions: questions.definition.sections.flatMap(({ fields }) =>
                  fields.map(({ id }) => id),
                ),
                answers,
                privacyNoticeVersion: questions.privacyNoticeVersion,
                consent,
              },
            })
          ).response,
        )
      }
      withdraw={() => callApi(withdrawMyEqualityAnswers, { params })}
    />
  );
}

function Equality() {
  const { candidateId = '' } = useParams();
  const readAll = useCallback(async (): Promise<Loaded> => {
    const params = { candidateId };
    const [application, questions, mine] = await Promise.all([
      callApi(getMyApplication, { params }),
      callApi(getEqualityQuestions, { params }),
      callApi(getMyEqualityAnswers, { params }),
    ]);
    return { application, questions, response: mine.response };
  }, [candidateId]);
  const { read, retry } = useRead(readAll);
  if (read.status === 'ready') {
    return (
      <PageColumn>
        <Flow {...read.data} />
      </PageColumn>
    );
  }
  return (
    <JobPageFrame
      title={TITLE}
      read={read}
      retry={retry}
      missing={{
        text: 'There are no equality monitoring questions for this application.',
        to: jobApplicationPath(candidateId),
        link: 'Back to your application',
      }}
    >
      {() => null}
    </JobPageFrame>
  );
}

/** The optional equality monitoring step: `/job-applications/:candidateId/equality`. */
export default function EqualityPage() {
  return (
    <OwnScreen>
      <Equality />
    </OwnScreen>
  );
}
