// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One application, read against what its grade asks for, and answered. A
// person answers every one: nothing here scores, sorts or refuses anybody.

import { call } from '@pixel-scientists/domain/api';
import { fileTypeLabels } from '@pixel-scientists/domain/files';
import { tableTotals, visibleFields } from '@pixel-scientists/domain/forms';
import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  AnswerView,
  Button,
  Link,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { AnswerHelpers, ButtonVariant } from '@pixel-scientists/ui';
import {
  AreaField,
  ConfirmDialog,
  FormDialog,
  money,
  naming,
  topField,
  useParam,
  useStepUp,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  askMembershipApproval,
  decideMembershipApplication,
  formatInstantDay,
  takeBackMembershipApproval,
} from '../contracts/index.ts';
import type { Application, DecideApplication } from '../contracts/index.ts';
import { loadApplication } from './loaders.ts';
import { Gate } from './Page.tsx';
import { APPLICATIONS_PATH, memberPath, MEMBERSHIP_PATH } from './paths.ts';
import { applicationWords, nameOf } from './words.ts';

const helpers: AnswerHelpers = { formatMoney, tableTotals, fileTypeLabels };

type Asking = 'accept' | 'refuse' | 'approval' | 'take-back';

function DecideDialog({
  application,
  outcome,
  onSaved,
  onClose,
}: {
  application: Application;
  outcome: DecideApplication['outcome'];
  onSaved: (application: Application) => void;
  onClose: () => void;
}) {
  const [words, setWords] = useState('');
  const stepUp = useStepUp();
  const accept = outcome === 'accept';
  const form = useSubmit(
    ['words'],
    naming(topField, async () => {
      const decided = await stepUp.run(() =>
        call(decideMembershipApplication, {
          params: { applicationId: application.id },
          body: { outcome, words },
        }),
      );
      if (decided !== null) onSaved(decided);
    }),
  );
  const { wouldOwe, currency } = application;
  return (
    <>
      {!stepUp.asking && (
        <FormDialog
          title={
            accept
              ? `Accept ${nameOf(application.member.party)}?`
              : `Do not accept ${nameOf(application.member.party)}?`
          }
          description={
            !accept
              ? 'They can apply again later.'
              : wouldOwe.length === 0
                ? 'There is nothing for them to pay.'
                : `They are asked for ${wouldOwe.map((each) => `${money(each.amountMinor, currency)} (${each.words})`).join(' and ')}.`
          }
          submit={accept ? 'Accept' : 'Do not accept'}
          tone={accept ? 'primary' : 'danger'}
          form={form}
          onClose={onClose}
        >
          <AreaField
            form={form}
            id="words"
            label="What they read with the answer (optional)"
            hint={
              accept
                ? 'Such as a welcome. They read it on the portal.'
                : 'Say why if it would help them. They read it on the portal.'
            }
            value={words}
            onChange={setWords}
          />
        </FormDialog>
      )}
      {stepUp.dialog}
    </>
  );
}

/** Whose turn it is, and what they can do. */
function Next({ application, ask }: { application: Application; ask: (asking: Asking) => void }) {
  const manage = useCan('membership.records.manage');
  const decide = useCan('membership.applications.decide');
  const { status, needsApproval, askedByMe, askedBy } = application;
  if (status !== 'waiting' && status !== 'asked') return null;
  const button = (kind: Asking, label: string, variant: ButtonVariant = 'secondary') => (
    <Button
      variant={variant}
      onClick={() => {
        ask(kind);
      }}
    >
      {label}
    </Button>
  );
  const answer = (
    <>
      {button('accept', 'Accept', 'primary')}
      {button('refuse', 'Do not accept', 'dangerOutline')}
    </>
  );
  if (status === 'waiting') {
    return (
      <Panel title="Answer it">
        <div className="flex flex-col gap-4">
          <p className="max-w-prose text-body text-ink">
            {needsApproval
              ? 'Two people agree on each application here. Check it, then ask a colleague to decide.'
              : 'Check it against what the grade asks for, then answer.'}
          </p>
          <div className="flex flex-wrap gap-3">
            {needsApproval
              ? manage && button('approval', 'Ask a colleague to decide', 'primary')
              : decide && answer}
          </div>
        </div>
      </Panel>
    );
  }
  return (
    <Panel title="Waiting for approval">
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-body text-ink">
          {askedByMe
            ? 'You asked a colleague to decide this, so someone else must.'
            : `${askedBy ?? 'A colleague'} checked this and asked for someone else to decide.`}
        </p>
        <div className="flex flex-wrap gap-3">
          {decide && !askedByMe && answer}
          {manage && button('take-back', 'Take the request back')}
        </div>
      </div>
    </Panel>
  );
}

function ApplicationView({ initial }: { initial: Application }) {
  const timeZone = useTenantTimeZone();
  const [application, setApplication] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const { member, grade, fromGrade, status, answers, message } = application;
  const name = nameOf(member.party);
  useRecordTitle(name);
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: Application) => {
    setApplication(next);
    setSaid(words);
    setAsking(null);
  };
  const params = { applicationId: application.id };
  const { label, tone } = applicationWords[status];
  return (
    <>
      <PageHeader
        title={name}
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Applications', to: APPLICATIONS_PATH },
          { label: name },
        ]}
        eyebrow={<Tag tone={tone}>{label}</Tag>}
        description={
          fromGrade === null
            ? `Applying to be ${grade.name}.`
            : `Asking to move from ${fromGrade.name} to ${grade.name}.`
        }
      />
      <p role="status" className="text-body text-ink empty:hidden">
        {said}
      </p>
      <Next application={application} ask={setAsking} />
      {application.decidedAt !== null && (
        <Panel title="The answer">
          <SummaryList
            items={[
              { term: 'Answer', value: label },
              { term: 'Day', value: formatInstantDay(application.decidedAt, timeZone) },
              { term: 'Decided by', value: application.decidedBy ?? 'Someone no longer here' },
              ...(application.decisionWords === ''
                ? []
                : [
                    {
                      term: 'What they read',
                      value: (
                        <span className="whitespace-pre-line">{application.decisionWords}</span>
                      ),
                    },
                  ]),
            ]}
          />
        </Panel>
      )}
      <div className="grid gap-stack lg:grid-cols-2">
        <Panel title="What they sent">
          <div className="flex flex-col gap-5">
            <SummaryList
              items={[
                {
                  term:
                    application.source === 'portal' ? 'Applied on the portal' : 'Added by staff',
                  value: formatInstantDay(application.sentAt, timeZone),
                },
                {
                  term: 'Emails go to',
                  value: application.writesTo ?? 'Nobody: there is no email address for them',
                },
                {
                  term: 'Record',
                  value: <Link to={memberPath(member.id)}>See their membership record</Link>,
                },
              ]}
            />
            {message !== '' && (
              <p className="max-w-prose whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">
                {message}
              </p>
            )}
            {message === '' && answers === null && (
              <p className="text-body text-muted">They sent no message or answers.</p>
            )}
            {answers !== null && (
              <AnswerView
                sections={answers.definition.sections}
                visible={visibleFields(answers.definition, answers.answers)}
                answers={answers.answers}
                helpers={helpers}
                noFiles="No files"
                headingLevel="h3"
              />
            )}
          </div>
        </Panel>
        <Panel title={`What ${grade.name} asks for`}>
          {application.criteria === '' ? (
            <p className="text-body text-muted">
              Nothing is written down for this grade. You can add it in Settings.
            </p>
          ) : (
            <p className="max-w-prose whitespace-pre-line text-body text-ink">
              {application.criteria}
            </p>
          )}
        </Panel>
      </div>
      {application.writesTo === null && status === 'waiting' && (
        <Notice tone="warning" title="They will not hear by email">
          There is no address to write to, so tell them the answer another way.
        </Notice>
      )}
      {(asking === 'accept' || asking === 'refuse') && (
        <DecideDialog
          application={application}
          outcome={asking}
          onClose={close}
          onSaved={(next) => {
            saved(
              next.status === 'asked'
                ? 'Your approval is recorded. It is waiting for someone else’s too.'
                : next.status === 'accepted'
                  ? 'They are accepted.'
                  : 'They are not accepted.',
            )(next);
          }}
        />
      )}
      {asking === 'approval' && (
        <ConfirmDialog
          title="Ask a colleague to decide?"
          description="It appears under Approvals for anyone who may decide applications. You cannot decide it yourself after asking."
          submit="Ask a colleague"
          onClose={close}
          action={async () => {
            saved('A colleague has been asked.')(await call(askMembershipApproval, { params }));
          }}
        />
      )}
      {asking === 'take-back' && (
        <ConfirmDialog
          title="Take the request back?"
          description="It goes back to waiting for an answer, and can be sent for approval again."
          submit="Take it back"
          onClose={close}
          action={async () => {
            saved('The request is taken back.')(await call(takeBackMembershipApproval, { params }));
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadApplication, useParam('applicationId'));
  return (
    <WhenLoaded state={state} label="Loading the application" retry={retry}>
      {(application) => <ApplicationView key={application.id} initial={application} />}
    </WhenLoaded>
  );
}

export default function ApplicationPage() {
  return (
    <Gate permission="membership.records.read" title="Application">
      <Loaded />
    </Gate>
  );
}
