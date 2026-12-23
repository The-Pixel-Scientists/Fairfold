// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring, after a grant application is sent: the shared step,
// with this application's questions and where its answers go.

import {
  getApplication,
  getMonitoringForm,
  getMonitoringResponse,
  saveMonitoringResponse,
  withdrawMonitoringResponse,
} from '@pixel-scientists/grants/contracts';
import type {
  Application,
  MonitoringForm,
  MonitoringResponse,
} from '@pixel-scientists/grants/contracts';
import { useParams } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { MonitoringFlow } from '../own/MonitoringFlow.tsx';
import type { MonitoringAnswers } from '../own/MonitoringFlow.tsx';
import { applicationPath } from '../paths.ts';
import { useRead } from '../party/useRead.ts';
import { closingTime, ukTimeOf } from './format.ts';
import { ApplyPage, ApplyScreen } from './parts.tsx';
import type { View } from './parts.tsx';
import { crumbs, loadingApplication } from './views.tsx';

interface Loaded {
  application: Application;
  form: MonitoringForm;
  response: MonitoringResponse | null;
}

const promises = [
  'We only use your answers to count totals. Staff and reviewers never see them next to your application.',
  'Your answers have no effect on your application or on whether you get a grant.',
];

function Flow({ application, form, response }: Loaded) {
  const params = { applicationId: application.id };
  const asAnswers = ({ answers, consentGivenAt }: MonitoringResponse): MonitoringAnswers => ({
    definition: form.definition,
    answers,
    agreedAt: ukTimeOf(consentGivenAt, application.round.timeZone),
  });
  return (
    <MonitoringFlow
      definition={form.definition}
      privacyNoticeVersion={form.privacyNoticeVersion}
      until={`until ${closingTime(form.closesAt, form.timeZone)}`}
      why="Your application has been sent. You can now answer a few questions that help the funder check it is reaching everyone."
      promises={promises}
      contact="the funder"
      response={response === null ? null : asAnswers(response)}
      back={applicationPath(application.id)}
      crumbs={(page) => crumbs(application, page)}
      send={async (answers, consent) =>
        asAnswers(
          await callApi(saveMonitoringResponse, {
            params,
            body: {
              formVersionId: form.formVersionId,
              answers,
              consent,
              privacyNoticeVersion: form.privacyNoticeVersion,
            },
          }),
        )
      }
      withdraw={() => callApi(withdrawMonitoringResponse, { params })}
    />
  );
}

const view = (loaded: Loaded): View => ({ body: <Flow {...loaded} /> });

function Monitoring() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, form, mine] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getMonitoringForm, { params }),
      callApi(getMonitoringResponse, { params }),
    ]);
    return { application, form, response: mine.response };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={loadingApplication}
      missing={{
        text: 'There are no equality monitoring questions for this application.',
        to: applicationPath(applicationId),
        link: 'Back to your application',
      }}
      view={view}
    />
  );
}

/** The optional equality monitoring step: `/applications/:applicationId/monitoring`. */
export default function MonitoringPage() {
  return (
    <ApplyScreen>
      <Monitoring />
    </ApplyScreen>
  );
}
