// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Referrals that came in through a public form. Nothing here is a case until
// a person has read it and taken it in.

import { call } from '@pixel-scientists/domain/api';
import {
  EmptyState,
  LongText,
  PageHeader,
  Panel,
  SummaryList,
  useLoad,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { listWaitingResponses } from '../contracts/index.ts';
import type { WaitingResponse } from '../contracts/index.ts';
import { Gate, LinkButton } from './Page.tsx';
import { CASES_PATH, takeInPath } from './paths.ts';
import { counted, formatMoment } from './words.ts';

const loadWaiting = () => call(listWaitingResponses, {});

function Referral({ response }: { response: WaitingResponse }) {
  const zone = useTenantTimeZone();
  const { boxes } = response;
  const name = `${boxes.givenName} ${boxes.familyName}`.trim() || 'No name given';
  const rows = [
    ['Service', response.service.name ?? ''],
    ['Sent', formatMoment(response.submittedAt, zone)],
    ['Email', boxes.email],
    ['Phone', boxes.phone],
    ['Referred by', boxes.referrer],
  ].filter(([, value]) => value !== '');
  return (
    <Panel
      title={name}
      actions={
        <LinkButton to={takeInPath(response.id)} variant="primary">
          Check and add <span className="sr-only">{name}</span>
        </LinkButton>
      }
    >
      <SummaryList
        items={[
          ...rows.map(([term = '', value]) => ({ term, value })),
          {
            term: 'Why',
            value:
              boxes.reason === '' ? (
                <span className="text-muted">Nothing said</span>
              ) : (
                <LongText label={`why ${name} was referred`}>{boxes.reason}</LongText>
              ),
          },
        ]}
      />
    </Panel>
  );
}

function Waiting() {
  const { state, retry } = useLoad(loadWaiting);
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Case Management', to: CASES_PATH },
          { label: 'Referrals from forms' },
        ]}
        title="Referrals from forms"
        description="Read each one and add it as a referral. To turn one down, add it first, so there is a record of who asked and why it was not for you."
      />
      <WhenLoaded state={state} label="Loading referrals" retry={retry}>
        {({ responses, more, takesAny }) =>
          responses.length === 0 ? (
            <EmptyState
              title={takesAny ? 'No referrals are waiting' : 'No referrals from forms come to you'}
              action={<LinkButton to={CASES_PATH}>Back to Case Management</LinkButton>}
            >
              <p>
                {takesAny
                  ? 'When someone fills in a form that a service takes referrals from, it shows here.'
                  : 'They go to the team that takes in new cases for a service, and to everyone who works on cases where the service is open to them all. An administrator sets this up.'}
              </p>
            </EmptyState>
          ) : (
            <>
              <p role="status" className="text-body text-muted">
                {more
                  ? `Showing the ${String(responses.length)} that have waited longest. The rest follow as you add these.`
                  : `${counted(responses.length, 'referral', 'referrals')} waiting, oldest first.`}
              </p>
              {responses.map((response) => (
                <Referral key={response.id} response={response} />
              ))}
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

export default function ReferralsPage() {
  return (
    <Gate permission="cases.cases.write" title="Referrals from forms">
      <Waiting />
    </Gate>
  );
}
