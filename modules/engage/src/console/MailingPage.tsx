// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  Notice,
  PageHeader,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  cancelMailing,
  getMailing as getMailingAgain,
  removeMailing,
  sendMailing,
} from '../contracts/index.ts';
import type { AudienceEstimate, DeliveryOutcome, Mailing } from '../contracts/index.ts';
import { hasAudience, loadEstimate, loadMailingPage } from './loaders.ts';
import type { MailingPageData } from './loaders.ts';
import { ConfirmDialog, Gate, LinkButton, None, Section, useParam } from './Page.tsx';
import { editMailingPath, ENGAGE_PATH } from './paths.ts';
import {
  audienceLabel,
  formatMoment,
  people,
  purposeLabel,
  reasonWords,
  stateWords,
} from './words.ts';

const count = (value: number) => value.toLocaleString('en-GB');

const reasonColumns = <Row extends { people: number }>(
  words: (row: Row) => string,
): readonly Column<Row>[] => [
  { key: 'reason', header: 'Why', rowHeader: true, cell: words },
  { key: 'people', header: 'People', align: 'end', cell: (row) => count(row.people) },
];

/** Who a draft would reach if it were sent now. Only sending decides: people may agree or withdraw before then. */
function Reach({ mailing }: { mailing: Mailing }) {
  const { state, retry } = useLoad(loadEstimate, mailing.id);
  return (
    <WhenLoaded state={state} label="Checking who this would reach" retry={retry}>
      {(found) =>
        'problem' in found ? (
          <Notice tone="warning" title="This mailing cannot be sent yet">
            {found.problem}
          </Notice>
        ) : (
          <Estimate estimate={found.estimate} />
        )
      }
    </WhenLoaded>
  );
}

function Estimate({ estimate }: { estimate: AudienceEstimate }) {
  return (
    <>
      <Stats
        label="Who this would reach"
        items={[
          { label: 'In the audience', value: count(estimate.people) },
          { label: 'Would be sent it', value: count(estimate.allowed) },
          { label: 'Would be left out', value: count(estimate.people - estimate.allowed) },
        ]}
      />
      {estimate.skipped.length > 0 && (
        <DataTable
          caption="Why people would be left out"
          columns={reasonColumns<AudienceEstimate['skipped'][number]>((row) =>
            reasonWords('skipped', row.code),
          )}
          rows={estimate.skipped}
          rowKey={(row) => row.code}
        />
      )}
      <p className="text-body text-muted">
        This is a count for now. Each person is checked again at the moment their email is sent, so
        someone who changes their mind before then is not written to.
      </p>
    </>
  );
}

/** What became of a mailing that was sent, is going out or was cancelled. */
function Outcomes({ mailing }: { mailing: Mailing }) {
  const { deliveries } = mailing;
  const left: readonly DeliveryOutcome[] = mailing.outcomes.filter(
    ({ state }) => state === 'skipped' || state === 'failed',
  );
  return (
    <>
      <Stats
        label="What happened"
        items={[
          { label: 'Sent', value: count(deliveries.sent) },
          { label: 'Left out', value: count(deliveries.skipped) },
          { label: 'Could not be sent', value: count(deliveries.failed) },
          { label: 'Waiting', value: count(deliveries.pending) },
        ]}
      />
      {left.length > 0 && (
        <DataTable
          caption="Why people were not sent it"
          columns={reasonColumns<DeliveryOutcome>((row) => reasonWords(row.state, row.code))}
          rows={left}
          rowKey={(row) => `${row.state}:${row.code ?? ''}`}
        />
      )}
    </>
  );
}

type Asking = 'send' | 'cancel' | 'remove' | null;

function MailingView({ initial }: { initial: MailingPageData }) {
  const navigate = useNavigate();
  const [mailing, setMailing] = useState(initial.mailing);
  const [asking, setAsking] = useState<Asking>(null);
  const manage = useCan('engage.mailings.manage');
  const send = useCan('engage.mailings.send');
  const draft = mailing.state === 'draft';
  const going = mailing.state === 'queued' || mailing.state === 'sending';
  const ready = mailing.subject !== '' && mailing.body !== '' && hasAudience(mailing);
  const params = { mailingId: mailing.id };
  const close = () => {
    setAsking(null);
  };

  const audience = audienceLabel(mailing.audience, initial.options);
  const purpose = purposeLabel(mailing.purpose);
  const { label, tone } = stateWords[mailing.state];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: mailing.name }]}
        title={mailing.name}
        eyebrow={<Tag tone={tone}>{label}</Tag>}
        actions={
          <>
            {draft && send && ready && (
              <Button
                variant="primary"
                onClick={() => {
                  setAsking('send');
                }}
              >
                Send mailing
              </Button>
            )}
            {draft && manage && (
              <LinkButton to={editMailingPath(mailing.id)}>Edit draft</LinkButton>
            )}
            {draft && manage && (
              <Button
                onClick={() => {
                  setAsking('remove');
                }}
              >
                Remove draft
              </Button>
            )}
            {going && (
              <Button
                onClick={() => {
                  void call(getMailingAgain, { params }).then(setMailing);
                }}
              >
                Check progress
              </Button>
            )}
            {going && send && (
              <Button
                onClick={() => {
                  setAsking('cancel');
                }}
              >
                Stop sending
              </Button>
            )}
          </>
        }
      />
      {draft && !ready && (
        <Notice tone="info" title="This draft is not ready to send">
          {manage
            ? 'Add a subject, the message, who it goes to and what they agreed to hear about. Then you can check who it would reach and send it.'
            : 'It needs a subject, the message, who it goes to and what they agreed to hear about before it can be sent.'}
        </Notice>
      )}
      {going && (
        <Notice tone="info" title="This mailing is going out">
          Emails are sent a few at a time. Check progress to see how far it has got, or stop it:
          anyone not yet written to is then left out.
        </Notice>
      )}
      <Section title="Message">
        <SummaryList
          items={[
            {
              term: 'Subject',
              value: mailing.subject === '' ? <None words="Not written yet" /> : mailing.subject,
            },
            { term: 'Goes to', value: audience ?? <None words="Not chosen yet" /> },
            {
              term: 'What they agreed to hear about',
              value: purpose ?? <None words="Not chosen yet" />,
            },
            ...(mailing.queuedAt === null
              ? []
              : [{ term: 'Sending started', value: formatMoment(mailing.queuedAt) }]),
            ...(mailing.completedAt === null
              ? []
              : [
                  {
                    term: mailing.state === 'cancelled' ? 'Stopped' : 'Finished',
                    value: formatMoment(mailing.completedAt),
                  },
                ]),
          ]}
        />
        {mailing.body !== '' && (
          <div className="max-w-3xl whitespace-pre-wrap rounded-md border border-divider p-4 text-body text-ink">
            {mailing.body}
          </div>
        )}
      </Section>
      {draft && ready && (
        <Section title="Who this would reach">
          <Reach mailing={mailing} />
        </Section>
      )}
      {!draft && (
        <Section title="What happened">
          <Outcomes mailing={mailing} />
        </Section>
      )}
      {asking === 'send' && (
        <ConfirmDialog
          title="Send this mailing?"
          description={`It goes to ${audience ?? 'its audience'} by email, to each person who has agreed to hear about ${(purpose ?? 'this').toLowerCase()}. Once sending starts you cannot change the words.`}
          submit="Send mailing"
          onClose={close}
          action={async () => {
            setMailing(await call(sendMailing, { params }));
            close();
          }}
        />
      )}
      {asking === 'cancel' && (
        <ConfirmDialog
          title="Stop sending this mailing?"
          description={`${people(mailing.deliveries.pending)} still waiting will not be sent it. Emails already sent cannot be taken back, and a stopped mailing cannot be started again.`}
          submit="Stop sending"
          tone="danger"
          onClose={close}
          action={async () => {
            setMailing(await call(cancelMailing, { params }));
            close();
          }}
        />
      )}
      {asking === 'remove' && (
        <ConfirmDialog
          title="Remove this draft?"
          description="The draft and its words are removed. You cannot undo this."
          submit="Remove draft"
          tone="danger"
          onClose={close}
          action={async () => {
            await call(removeMailing, { params });
            navigate(ENGAGE_PATH);
          }}
        />
      )}
    </>
  );
}

function LoadedMailing({ mailingId }: { mailingId: string }) {
  const { state, retry } = useLoad(loadMailingPage, mailingId);
  return (
    <WhenLoaded state={state} label="Loading the mailing" retry={retry}>
      {(loaded) => <MailingView initial={loaded} />}
    </WhenLoaded>
  );
}

/** One mailing: its words, who it goes to, and who it would reach or what became of it. */
export default function MailingPage() {
  return (
    <Gate permission="engage.mailings.read" title="Mailing">
      <LoadedMailing mailingId={useParam('mailingId')} />
    </Gate>
  );
}
