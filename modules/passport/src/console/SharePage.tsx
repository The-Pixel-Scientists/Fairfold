// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One funder's request, on the organisation's side: what it asked for, what
// goes, exactly what the funder will read, and the decision. Once decided,
// the page shows what went and nothing on it can change.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  CheckboxGroup,
  DataTable,
  ErrorSummary,
  FormField,
  Notice,
  PageHeader,
  Panel,
  Select,
  SummaryList,
  Tag,
  Textarea,
  useCan,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, SummaryItem } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { approveShare, chooseShare, refuseShare } from '../contracts/index.ts';
import type { DocumentSummary, Share, ShareDocument } from '../contracts/index.ts';
import { loadShare } from './loaders.ts';
import { ConfirmDialog, FormDialog, Gate, None, Said, useParam } from './Page.tsx';
import { PASSPORT_PATH, SHARES_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SharedProfile } from './SharedProfile.tsx';
import { useStepUp } from './useStepUp.tsx';
import { formatDay, sectionWords, shareStatusWords } from './words.ts';

/** A document's answer in the form: one of ours, that we have none, or nothing yet. */
const NOT_HELD = 'not_held';
type Answers = Readonly<Record<number, string>>;

const answersOf = (documents: readonly ShareDocument[]): Answers =>
  Object.fromEntries(
    documents.map(({ position, documentId, notHeld }) => [
      position,
      notHeld ? NOT_HELD : (documentId ?? ''),
    ]),
  );

function Choices({
  share,
  documents,
  onDirty,
  onSaved,
}: {
  share: Share;
  documents: readonly DocumentSummary[];
  onDirty: (dirty: boolean) => void;
  onSaved: () => void;
}) {
  const [sections, setSections] = useState<readonly string[]>(share.sections);
  const [answers, setAnswers] = useState(() => answersOf(share.documents));
  const change = (next: { sections?: readonly string[]; answers?: Answers }) => {
    if (next.sections !== undefined) setSections(next.sections);
    if (next.answers !== undefined) setAnswers(next.answers);
    onDirty(true);
  };
  const opened = useOpened(share);
  const form = useSubmit(
    ['sections'],
    naming(topField, async () => {
      const body = {
        sections: share.asked.filter((section) => sections.includes(section)),
        documents: share.documents.map(({ position }) => {
          const answer = answers[position] ?? '';
          const notHeld = answer === NOT_HELD;
          return { position, documentId: notHeld || answer === '' ? null : answer, notHeld };
        }),
      };
      await opened((options) =>
        call(chooseShare, { params: { shareId: share.id }, body }, options),
      );
      onDirty(false);
      onSaved();
    }),
  );
  return (
    <Panel title="Choose what goes">
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {share.asked.length > 0 && (
          <CheckboxGroup
            legend="Parts of your profile they asked for"
            name="sections"
            id="sections"
            values={sections}
            onValuesChange={(values) => {
              change({ sections: values });
            }}
            options={share.asked.map((value) => ({ value, label: sectionWords[value] }))}
            error={form.errorFor('sections')}
          />
        )}
        {share.documents.map(({ position, asked }) => (
          <FormField
            key={position}
            id={`document-${String(position)}`}
            label={asked.name}
            hint={
              asked.needed
                ? 'They need this, or to know that you do not have it.'
                : 'They would like this if you have it.'
            }
          >
            <Select
              value={answers[position] ?? ''}
              onChange={(event) => {
                change({ answers: { ...answers, [position]: event.currentTarget.value } });
              }}
            >
              <option value="">{asked.needed ? 'Choose an answer' : 'Send nothing'}</option>
              {documents.map(({ id, title, expiresOn, state }) => (
                <option key={id} value={id}>
                  {title}
                  {state === 'run_out' && expiresOn !== null && `, ran out ${formatDay(expiresOn)}`}
                </option>
              ))}
              <option value={NOT_HELD}>We do not have this</option>
            </Select>
          </FormField>
        ))}
        <div>
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save choices
          </Button>
        </div>
      </form>
    </Panel>
  );
}

const documentColumns: readonly Column<ShareDocument>[] = [
  {
    key: 'asked',
    header: 'They asked for',
    rowHeader: true,
    cell: (row) => <span className="block min-w-40 whitespace-normal">{row.asked.name}</span>,
  },
  {
    key: 'answer',
    header: 'Answer',
    cell: (row) => (
      <span className="block max-w-96 min-w-40 wrap-anywhere whitespace-normal">
        {row.title === null
          ? row.notHeld
            ? 'We do not have this'
            : 'Nothing chosen'
          : `${row.title}, version ${String(row.number ?? 1)}`}
      </span>
    ),
  },
  {
    key: 'expires',
    header: 'Good until',
    cell: (row) =>
      row.expiresOn === null ? <None words="No last day" /> : formatDay(row.expiresOn),
  },
];

const deliveredColumn: Column<ShareDocument> = {
  key: 'delivered',
  header: 'Their copy',
  cell: (row) =>
    row.title === null ? <None words="Nothing to send" /> : row.delivered ? 'Sent' : 'On its way',
};

function Refuse({
  share,
  onClose,
  onDone,
}: {
  share: Share;
  onClose: () => void;
  onDone: (words: string) => void;
}) {
  const [reason, setReason] = useState('');
  const form = useSubmit(
    ['reason'],
    naming(topField, async () => {
      await call(refuseShare, { params: { shareId: share.id }, body: { reason } });
      onDone(`Refused. ${share.funder} is told that you said no, and gets nothing.`);
    }),
  );
  return (
    <FormDialog
      title={`Refuse ${share.funder}?`}
      description="Nothing goes to them. They are told that you said no."
      submit="Refuse"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      <FormField
        id="reason"
        label="Why"
        hint="For your own organisation. The funder never sees it."
        optional
        error={form.errorFor('reason')}
      >
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}

function OneShare({
  share,
  documents,
  onDone,
}: {
  share: Share;
  documents: readonly DocumentSummary[];
  onDone: (words: string) => void;
}) {
  const manage = useCan('passport.profile.manage');
  const mayApprove = useCan('passport.shares.approve');
  const stepUp = useStepUp();
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<'approve' | 'refuse' | null>(null);
  useLeaveGuard(dirty);
  const waiting = share.status === 'waiting';
  const status = shareStatusWords[share.status];
  const { funder, content } = share;
  const close = () => {
    setOpen(null);
  };
  const done = (words: string) => {
    close();
    setDirty(false);
    onDone(words);
  };
  const facts: SummaryItem[] = [
    { term: 'What it is for', value: share.purpose },
    { term: 'Status', value: <Tag tone={status.tone}>{status.label}</Tag> },
    { term: 'You opened it', value: formatDay(share.openedAt) },
    ...(share.decidedAt === null
      ? [{ term: 'Last day to answer', value: formatDay(share.closesOn) }]
      : [
          {
            term: 'Decided',
            value: `${formatDay(share.decidedAt)}${share.decidedBy === null ? '' : ` by ${share.decidedBy}`}`,
          },
        ]),
    ...(share.reason === null ? [] : [{ term: 'Your note', value: share.reason }]),
  ];
  const nothing =
    share.sections.length === 0 && share.documents.every(({ title }) => title === null);
  return (
    <>
      <Panel title="The request">
        <SummaryList items={facts} />
      </Panel>
      {waiting && manage && (
        <Choices
          share={share}
          documents={documents}
          onDirty={setDirty}
          onSaved={() => {
            onDone(`Choices saved. Check what ${funder} will get below.`);
          }}
        />
      )}
      {share.status !== 'refused' && share.status !== 'closed' && (
        <section aria-labelledby="what-goes" className="flex min-w-0 flex-col gap-stack">
          <h2 id="what-goes" className="text-lg font-semibold tracking-tight text-ink">
            {waiting ? `What ${funder} will get` : `What ${funder} got`}
          </h2>
          {nothing ? (
            <p className="text-body text-muted">
              {waiting ? 'Nothing yet. Choose something above.' : 'Nothing was sent.'}
            </p>
          ) : (
            content !== null && (
              <SharedProfile content={content} people={share.people} sections={share.sections} />
            )
          )}
          {share.documents.length > 0 && (
            <Panel title="Documents">
              <DataTable
                caption="Documents in this share"
                captionHidden
                columns={waiting ? documentColumns : [...documentColumns, deliveredColumn]}
                rows={share.documents}
                rowKey={(row) => String(row.position)}
              />
            </Panel>
          )}
        </section>
      )}
      {waiting &&
        (mayApprove ? (
          <Panel title="Decide">
            {dirty ? (
              <p className="text-body text-ink">
                Save your choices first, so you can check exactly what goes.
              </p>
            ) : (
              <p className="text-body text-ink">
                Once you approve, {funder} keeps its own copy of everything above. You can stop
                future requests, but you cannot take this one back.
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <Button
                variant="primary"
                aria-disabled={dirty || undefined}
                onClick={() => {
                  if (!dirty) setOpen('approve');
                }}
              >
                Approve and share
              </Button>
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setOpen('refuse');
                }}
              >
                Refuse
              </Button>
            </div>
          </Panel>
        ) : (
          <Notice title="Someone else decides this">
            Ask a member who can approve shares to look at it before {formatDay(share.closesOn)}.
          </Notice>
        ))}
      {open === 'approve' && (
        <ConfirmDialog
          title={`Share this with ${funder}?`}
          description="They get a fixed copy of what is on this page. It cannot be taken back."
          submit="Approve and share"
          paused={stepUp.asking}
          action={async () => {
            const shared = await stepUp.run(() =>
              call(approveShare, {
                params: { shareId: share.id },
                body: { reading: share.reading },
              }),
            );
            if (shared !== null) done(`Shared with ${funder}.`);
          }}
          onClose={close}
        />
      )}
      {open === 'refuse' && <Refuse share={share} onClose={close} onDone={done} />}
      {stepUp.dialog}
    </>
  );
}

function Page() {
  const shareId = useParam('shareId');
  const { state, retry } = useLoad(loadShare, shareId);
  const [notice, setNotice] = useState('');
  const title = state.status === 'ready' ? `Share with ${state.value.share.funder}` : 'Share';
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Shares', to: SHARES_PATH },
          { label: title },
        ]}
      />
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading the share" retry={retry}>
        {({ share, documents }) => (
          <OneShare
            share={share}
            documents={documents}
            onDone={(words) => {
              setNotice(words);
              retry();
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

export default function SharePage() {
  return (
    <Gate permission="passport.profile.read" title="Share">
      <Page />
    </Gate>
  );
}
