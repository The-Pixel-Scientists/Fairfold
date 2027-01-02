// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One send: what it changed and, while answers clash, both sides of each
// with a choice for someone to make. Nothing is decided for them, and the
// server refuses a choice made against an answer that has changed since.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  Dialog,
  ErrorSummary,
  Link,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  SummaryList,
  Tag,
  useLoad,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { discardSubmission, getSubmission, settleSubmission } from '../contracts/index.ts';
import type { FieldAnswer, SettleInput, Submission } from '../contracts/index.ts';
import { AnswerText, Gate, LinkButton, useParam } from './Page.tsx';
import { FIELD_PATH, SENDS_PATH } from './paths.ts';
import { controlId, FieldInput } from './phone/Fields.tsx';
import { formatMoment, outcomeWords, statusWords } from './words.ts';

const loadSend = (submissionId: string) => call(getSubmission, { params: { submissionId } });

type Clash = Submission['clashes'][number];
type Side = '' | 'record' | 'phone' | 'new';

function ClashChoice({
  clash,
  side,
  written,
  error,
  onSide,
  onWritten,
}: {
  clash: Clash;
  side: Side;
  written: FieldAnswer;
  error: string | undefined;
  onSide: (side: Side) => void;
  onWritten: (answer: FieldAnswer) => void;
}) {
  const { field, record, phone } = clash;
  const id = `choose-${controlId(field.id)}`;
  return (
    <div className="flex flex-col gap-4 border-t border-divider pt-5 first:border-t-0 first:pt-0">
      <RadioGroup
        id={id}
        name={id}
        legend={field.label}
        error={error}
        value={side}
        onValueChange={(value) => {
          onSide(value as Side);
        }}
        options={[
          {
            value: 'record',
            label: 'Keep what is on the record',
            hint: <AnswerText field={field} answer={record} />,
          },
          {
            value: 'phone',
            label: 'Use what the phone sent',
            hint: <AnswerText field={field} answer={phone} />,
          },
          { value: 'new', label: 'Write a new answer' },
        ]}
      />
      {side === 'new' && (
        <div className="border-l-2 border-divider pl-4">
          <FieldInput
            field={{ ...field, label: `New answer: ${field.label}` }}
            answer={written}
            onChange={onWritten}
          />
        </div>
      )}
    </div>
  );
}

/** Both answers together, for a new one to start from. */
const bothOf = ({ field, record, phone }: Clash): FieldAnswer =>
  field.kind === 'paragraphs' && typeof record === 'string' && typeof phone === 'string'
    ? [record, phone].filter((text) => text !== '').join('\n\n')
    : record;

function Settle({ submission, reload }: { submission: Submission; reload: () => void }) {
  const [sides, setSides] = useState<Readonly<Record<string, Side>>>({});
  const [written, setWritten] = useState<Readonly<Record<string, FieldAnswer>>>({});
  const [discarding, setDiscarding] = useState(false);
  const [movedOn, setMovedOn] = useState(false);
  const { clashes, waiting, id: submissionId } = submission;
  const params = { submissionId };
  const names = clashes.map(({ field }) => `choose-${controlId(field.id)}`);

  const form = useSubmit(names, async () => {
    const choices: SettleInput['choices'] = {};
    const errors: { field: string; message: string }[] = [];
    for (const clash of clashes) {
      const { id } = clash.field;
      const side = sides[id] ?? '';
      if (side === '') {
        errors.push({
          field: `body.choose-${controlId(id)}`,
          message: `Choose an answer for ${clash.field.label}.`,
        });
        continue;
      }
      choices[id] = {
        seen: clash.record,
        keep:
          side === 'record'
            ? clash.record
            : side === 'phone'
              ? clash.phone
              : (written[id] ?? bothOf(clash)),
      };
    }
    if (errors.length > 0) throw new ProblemError(400, 'Check the form.', { errors });
    try {
      await call(settleSubmission, { params, body: { choices } });
    } catch (error) {
      if (error instanceof ProblemError && error.status === 409) setMovedOn(true);
      throw error;
    }
    reload();
  });
  const discard = useSubmit([], async () => {
    await call(discardSubmission, { params });
    reload();
  });

  return (
    <Panel title="Choose between the answers">
      <p className="text-body text-ink">
        {clashes.length === 0
          ? 'The answers no longer clash with the record. Save to put them on it.'
          : `Someone changed ${clashes.length === 1 ? 'an answer' : `${String(clashes.length)} answers`} on the record while the phone was out. Nothing the phone changed is on the record until you save.`}
      </p>
      <form noValidate onSubmit={form.onSubmit} className="mt-4 flex flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {movedOn && (
          <div>
            <Button onClick={reload}>Show the answers as they are now</Button>
          </div>
        )}
        {clashes.map((clash) => {
          const { id } = clash.field;
          return (
            <ClashChoice
              key={id}
              clash={clash}
              side={sides[id] ?? ''}
              written={written[id] ?? bothOf(clash)}
              error={form.errorFor(`choose-${controlId(id)}`)}
              onSide={(side) => {
                setSides((now) => ({ ...now, [id]: side }));
              }}
              onWritten={(answer) => {
                setWritten((now) => ({ ...now, [id]: answer }));
              }}
            />
          );
        })}
        {waiting.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-semibold text-ink">
              Goes on the record with your choices
            </h3>
            <SummaryList
              items={waiting.map(({ field, phone }) => ({
                term: field.label,
                value: <AnswerText field={field} answer={phone} />,
              }))}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save to the record
          </Button>
          <Button
            variant="quiet"
            onClick={() => {
              setDiscarding(true);
            }}
          >
            Use none of the phone&apos;s answers
          </Button>
        </div>
      </form>
      {discarding && (
        <Dialog
          open
          onOpenChange={setDiscarding}
          title="Use none of the phone's answers?"
          description="The record stays as it is, and what the phone sent is kept in its history. This choice can't be undone. Photos and lines the phone added stay on the record."
          actions={
            <>
              <Button
                data-autofocus
                onClick={() => {
                  setDiscarding(false);
                }}
              >
                Go back
              </Button>
              <Button
                type="submit"
                form="discard-send"
                variant="danger"
                aria-disabled={discard.pending || undefined}
              >
                Use none of them
              </Button>
            </>
          }
        >
          <form id="discard-send" noValidate onSubmit={discard.onSubmit}>
            {discard.errors[0] !== undefined && (
              <p role="alert" className="text-body font-medium text-danger">
                {discard.errors[0].message}
              </p>
            )}
          </form>
        </Dialog>
      )}
    </Panel>
  );
}

type Changed = Submission['changed'][number];

const changedColumns: readonly Column<Changed>[] = [
  { key: 'label', header: 'Question', rowHeader: true, cell: (row) => row.label },
  { key: 'outcome', header: 'What happened to it', cell: (row) => outcomeWords[row.outcome] },
];

function Send({ submission, reload }: { submission: Submission; reload: () => void }) {
  const zone = useTenantTimeZone();
  const title = submission.title ?? submission.kindLabel;
  useRecordTitle(title);
  const { status, settledAt, settledBy, sentBy } = submission;
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Field App', to: FIELD_PATH },
          { label: 'Everything sent', to: SENDS_PATH },
          { label: title },
        ]}
        eyebrow={<Tag tone={statusWords[status].tone}>{statusWords[status].label}</Tag>}
        title={title}
        description={`${submission.kindLabel} filled in on ${submission.phone}.`}
        actions={
          submission.path !== null && <LinkButton to={submission.path}>Open the record</LinkButton>
        }
      />
      {status === 'waiting' && !submission.canSettle && (
        <Notice tone="warning" title="Waiting for someone to choose">
          <p>You can see that answers clash, but not settle them.</p>
        </Notice>
      )}
      {status === 'waiting' && submission.canSettle && (
        <Settle submission={submission} reload={reload} />
      )}
      <Panel title="How it went">
        <SummaryList
          items={[
            { term: 'Sent by', value: sentBy.name ?? 'A former member' },
            { term: 'Finished on the phone', value: formatMoment(submission.capturedAt, zone) },
            { term: 'Arrived', value: formatMoment(submission.receivedAt, zone) },
            { term: 'Photos added', value: submission.photoCount },
            ...(settledAt === null
              ? []
              : [
                  {
                    term: status === 'discarded' ? 'Answers deleted' : 'Settled',
                    value: `${formatMoment(settledAt, zone)}, by ${settledBy?.name ?? 'a former member'}`,
                  },
                ]),
          ]}
        />
      </Panel>
      {submission.changed.length > 0 && (
        <Panel title="Answers it changed">
          <DataTable
            caption="Answers changed on the phone"
            captionHidden
            columns={changedColumns}
            rows={submission.changed}
            rowKey={(row) => row.fieldId}
          />
          <p className="mt-3 text-body text-muted">
            Once a send is settled only this is kept. The answers themselves are on{' '}
            {submission.path === null ? 'the record' : <Link to={submission.path}>the record</Link>}
            .
          </p>
        </Panel>
      )}
    </>
  );
}

function Loaded({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadSend, submissionId);
  return (
    <WhenLoaded state={state} label="Loading what was sent" retry={retry}>
      {(submission) => <Send submission={submission} reload={retry} />}
    </WhenLoaded>
  );
}

export default function SendPage() {
  const submissionId = useParam('submissionId');
  return (
    <Gate permission="field.work.use" title="Sent from a phone">
      <Loaded key={submissionId} submissionId={submissionId} />
    </Gate>
  );
}
