// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One vacancy: what happens to it next, who has applied, the job as it is
// advertised, how candidates are chosen, and every change to it.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  DataTable,
  Link,
  Notice,
  PageHeader,
  Panel,
  PermittedLink,
  RecordHistory,
  SaidNotice,
  Stats,
  SummaryList,
  Tabs,
  Tag,
  useCan,
  useLoad,
  useNavigate,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  ConfirmDialog,
  count,
  counted,
  FormDialog,
  GO_AHEAD,
  GoAhead,
  LinkButton,
  naming,
  None,
  Section,
  topField,
  useParam,
  useStepUp,
} from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  askVacancyApproval,
  copyVacancy,
  decideVacancy,
  endedKinds,
  finishVacancySift,
  formatInstant,
  formatInstantDay,
  formatSalary,
  getVacancyHistory,
  removeVacancy,
  setVacancyStatus,
  takeBackVacancyApproval,
} from '../contracts/index.ts';
import type { PanelMember, SlotList, Vacancy } from '../contracts/index.ts';
import { AddTimesDialog, InterviewTimes } from './InterviewTimes.tsx';
import { loadChoices, loadInterviews, loadVacancy } from './loaders.ts';
import { Gate } from './Page.tsx';
import {
  candidatesOf,
  editVacancyPath,
  formPath,
  RECRUITMENT_PATH,
  VACANCIES_PATH,
  vacancyPath,
} from './paths.ts';
import { QuestionsForm } from './QuestionsForm.tsx';
import { ScoreBoardPanel } from './ScoreBoard.tsx';
import { SelectionForm, weightWords } from './SelectionForm.tsx';
import { vacancyStatusWords } from './words.ts';

type Asking =
  | 'ask'
  | 'take-back'
  | 'approve'
  | 'refuse'
  | 'advertise'
  | 'close'
  | 'reopen'
  | 'finish'
  | 'cancel'
  | 'copy'
  | 'remove';

interface Next {
  title: string;
  words: string;
}

function stillSifting({ stages }: Vacancy): string {
  const still = stages.reduce(
    (sum, stage) => (stage.kind === 'sift' ? sum + stage.candidates : sum),
    0,
  );
  if (still === 0) return 'Nobody is still at shortlisting.';
  return still === 1
    ? '1 candidate is still at shortlisting.'
    : `${count(still)} candidates are still at shortlisting.`;
}

/** What has to happen next, and who does it. */
function nextFor(vacancy: Vacancy, now: number): Next | null {
  const { status, approval } = vacancy;
  const over = vacancy.closesAt !== null && Date.parse(vacancy.closesAt) <= now;
  switch (status) {
    case 'draft':
      if (approval?.standing === 'rejected') {
        return {
          title: 'Not approved',
          words: 'Whoever decides did not approve it. Change it, then ask again or remove it.',
        };
      }
      return vacancy.needsApproval
        ? {
            title: 'Next: ask for approval',
            words:
              'Say why the post is needed, what you are looking for and who is on the panel. Then someone else approves it.',
          }
        : {
            title: 'Next: advertise it',
            words: 'Say what you are looking for and who is on the panel, then advertise the job.',
          };
    case 'asked':
      return {
        title: 'Next: approve it or not',
        words: `Someone other than ${approval?.askedBy ?? 'the member who asked'} decides. Nobody outside can see it yet.`,
      };
    case 'approved':
      return {
        title: 'Next: advertise it',
        words: 'It is approved. Advertise it, and people can apply on the portal.',
      };
    case 'open':
      return over
        ? {
            title: 'Applications have closed',
            words: 'The closing time has passed. Finish shortlisting when the panel has scored.',
          }
        : null;
    case 'closed':
      return vacancy.applied > 0 && vacancy.siftFinishedAt === null
        ? {
            title: 'Next: finish shortlisting',
            words:
              'Move candidates on once the panel has scored them, then finish shortlisting. Scores are then fixed, and the panel sees who everyone is.',
          }
        : null;
    case 'cancelled':
      return { title: 'This vacancy was cancelled', words: 'Copy it to start again.' };
  }
}

/** Finishing shortlisting or cancelling, either of which the API may warn about first. */
function WarnedDialog({
  title,
  description,
  submit,
  tone = 'primary',
  anyway,
  action,
  onClose,
}: {
  title: string;
  description: string;
  submit: string;
  tone?: 'primary' | 'danger';
  /** What the box says once the API has warned. */
  anyway: string;
  action: (goAhead: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [goAhead, setGoAhead] = useState(false);
  const form = useSubmit(
    [GO_AHEAD],
    naming(topField, () => action(goAhead)),
  );
  return (
    <FormDialog
      title={title}
      description={description}
      submit={submit}
      tone={tone}
      form={form}
      onClose={onClose}
    >
      <GoAhead form={form} label={anyway} checked={goAhead} onChange={setGoAhead} />
    </FormDialog>
  );
}

function StageCounts({ vacancy }: { vacancy: Vacancy }) {
  const see = useCan('people.candidates.read');
  return (
    <Panel
      title="Candidates"
      actions={
        see && vacancy.applied > 0 && <Link to={candidatesOf(vacancy.id)}>See them all</Link>
      }
    >
      {vacancy.applied === 0 ? (
        <p className="text-body text-muted">
          {vacancy.status === 'open' ? 'Nobody has applied yet.' : 'Nobody has applied.'}
        </p>
      ) : (
        <ul className="grid gap-x-8 sm:grid-cols-2">
          {vacancy.stages.map((stage) => (
            <li
              key={stage.id}
              className="flex items-baseline justify-between gap-4 border-b border-divider py-2.5 text-body"
            >
              {see && stage.candidates > 0 ? (
                <Link to={candidatesOf(vacancy.id, stage.id)}>{stage.name}</Link>
              ) : (
                <span className="text-ink">{stage.name}</span>
              )}
              <span className="font-semibold text-ink tabular-nums">{count(stage.candidates)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Standing({ vacancy, timeZone }: { vacancy: Vacancy; timeZone: string }) {
  const moment = (at: string | null) => (at === null ? 'Not yet' : formatInstant(at, timeZone));
  const { approval } = vacancy;
  const still = vacancy.stages
    .filter(({ kind }) => !endedKinds.includes(kind))
    .reduce((total, { candidates }) => total + candidates, 0);
  return (
    <>
      <Stats
        label="Candidates"
        items={[
          { label: 'Applied', value: count(vacancy.applied) },
          { label: 'Still in it', value: count(still) },
          { label: 'Hired', value: `${count(vacancy.hired)} of ${count(vacancy.posts)}` },
          {
            label: 'Closes',
            value:
              vacancy.closesAt === null
                ? 'When you close it'
                : formatInstantDay(vacancy.closesAt, timeZone),
          },
        ]}
      />
      <StageCounts vacancy={vacancy} />
      <Panel title="Dates and approval">
        <SummaryList
          items={[
            { term: 'Run by', value: vacancy.lead?.name ?? 'No one yet' },
            ...(approval === null
              ? []
              : [
                  {
                    term: 'Approval',
                    value: `${
                      {
                        pending: 'Asked for',
                        approved: 'Approved, asked for',
                        rejected: 'Not approved, asked for',
                        withdrawn: 'Taken back, asked for',
                      }[approval.standing]
                    } by ${approval.askedBy ?? 'someone no longer here'} on ${formatInstantDay(approval.askedAt, timeZone)}${
                      approval.needed > 1
                        ? `, ${count(approval.given)} of ${count(approval.needed)} given`
                        : ''
                    }`,
                  },
                ]),
            { term: 'Advertised', value: moment(vacancy.openedAt) },
            { term: 'Closed', value: moment(vacancy.closedAt) },
            { term: 'Shortlisting finished', value: moment(vacancy.siftFinishedAt) },
          ]}
        />
      </Panel>
    </>
  );
}

function Job({ vacancy, change }: { vacancy: Vacancy; change: boolean }) {
  const essential = vacancy.criteria.filter((criterion) => criterion.essential);
  const desirable = vacancy.criteria.filter((criterion) => !criterion.essential);
  const salary = formatSalary(vacancy);
  const lines = (names: readonly { id: string; name: string }[]) => (
    <ul className="list-disc ps-5">
      {names.map(({ id, name }) => (
        <li key={id}>{name}</li>
      ))}
    </ul>
  );
  return (
    <>
      <Panel
        title="The advert"
        actions={change && <LinkButton to={editVacancyPath(vacancy.id)}>Change the job</LinkButton>}
      >
        <div className="flex flex-col gap-5">
          {vacancy.summary !== '' && (
            <p className="max-w-prose text-body font-medium text-ink">{vacancy.summary}</p>
          )}
          <SummaryList
            items={[
              { term: 'Pay', value: salary === '' ? 'Not said' : salary },
              ...(vacancy.salaryNote === ''
                ? []
                : [{ term: 'About the pay', value: vacancy.salaryNote }]),
              { term: 'Where', value: vacancy.place === '' ? 'Not said' : vacancy.place },
              { term: 'Hours', value: vacancy.hours === '' ? 'Not said' : vacancy.hours },
              { term: 'Contract', value: vacancy.contract?.name ?? 'Not said' },
              ...(essential.length === 0 ? [] : [{ term: 'Essential', value: lines(essential) }]),
              ...(desirable.length === 0 ? [] : [{ term: 'Desirable', value: lines(desirable) }]),
            ]}
          />
          <p className="max-w-prose whitespace-pre-line text-body text-ink">
            {vacancy.description === ''
              ? 'Nothing is written about the job yet.'
              : vacancy.description}
          </p>
        </div>
      </Panel>
      <Panel title="What people send">
        <SummaryList
          items={[
            {
              term: vacancy.form === null ? 'Message' : 'Form',
              value:
                vacancy.form === null ? (
                  'Why they are applying'
                ) : (
                  <PermittedLink permission="forms.forms.manage" to={formPath(vacancy.form.id)}>
                    {vacancy.form.name}
                  </PermittedLink>
                ),
            },
            {
              term: 'Files',
              value:
                vacancy.documents.length === 0
                  ? 'None'
                  : vacancy.documents
                      .map(({ name, required }) => (required ? name : `${name} (optional)`))
                      .join(', '),
            },
          ]}
        />
      </Panel>
      <Panel title="Why the post is needed">
        <p className="max-w-prose whitespace-pre-line text-body text-ink">
          {vacancy.businessCase === ''
            ? 'Nothing is written yet. Whoever approves the vacancy reads this.'
            : vacancy.businessCase}
        </p>
      </Panel>
    </>
  );
}

const panelColumns: readonly Column<PanelMember>[] = [
  {
    key: 'name',
    header: 'Person',
    rowHeader: true,
    cell: (row) => row.name ?? 'Someone no longer here',
  },
  {
    key: 'sift',
    header: 'Shortlisting',
    cell: (row) =>
      row.sifts ? (
        `${count(row.siftSent)} scored, ${count(row.siftToDo)} to do`
      ) : (
        <None words="Does not shortlist" />
      ),
  },
  {
    key: 'interview',
    header: 'Interviews',
    cell: (row) =>
      row.interviews ? (
        `${count(row.interviewSent)} scored, ${count(row.interviewToDo)} to do`
      ) : (
        <None words="Does not interview" />
      ),
  },
];

function SelectionEditor({
  vacancy,
  onSaved,
  onCancel,
}: {
  vacancy: Vacancy;
  onSaved: (vacancy: Vacancy) => void;
  onCancel: () => void;
}) {
  const { state, retry } = useLoad(loadChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => (
        <SelectionForm vacancy={vacancy} choices={choices} onSaved={onSaved} onCancel={onCancel} />
      )}
    </WhenLoaded>
  );
}

function Choosing({
  vacancy,
  change,
  onSaved,
}: {
  vacancy: Vacancy;
  change: boolean;
  onSaved: (vacancy: Vacancy) => void;
}) {
  const [changing, setChanging] = useState(false);
  if (changing) {
    return (
      <SelectionEditor
        vacancy={vacancy}
        onSaved={(next) => {
          setChanging(false);
          onSaved(next);
        }}
        onCancel={() => {
          setChanging(false);
        }}
      />
    );
  }
  const hidden = vacancy.formQuestions.filter((question) => question.hidden);
  return (
    <>
      <Panel
        title="What you are looking for"
        actions={
          change && (
            <Button
              onClick={() => {
                setChanging(true);
              }}
            >
              Change criteria and panel
            </Button>
          )
        }
      >
        <DataTable
          caption="Criteria candidates are scored on"
          captionHidden
          columns={[
            {
              key: 'name',
              header: 'Criterion',
              rowHeader: true,
              cell: (row) => (
                <span className="block min-w-56 max-w-xl wrap-anywhere whitespace-normal">
                  {row.name}
                  {row.guidance !== '' && (
                    <span className="block whitespace-pre-line text-sm text-muted">
                      {row.guidance}
                    </span>
                  )}
                </span>
              ),
            },
            {
              key: 'kind',
              header: 'Needed',
              cell: (row) => (row.essential ? 'Essential' : 'Desirable'),
            },
            {
              key: 'steps',
              header: 'Scored at',
              cell: (row) =>
                [
                  ...(row.atSift ? ['Shortlisting'] : []),
                  ...(row.atInterview ? ['Interview'] : []),
                ].join(', '),
            },
            { key: 'weight', header: 'Weight', cell: (row) => weightWords(row.weight) },
          ]}
          rows={vacancy.criteria}
          rowKey={(row) => row.id}
          empty={
            <p className="text-body text-muted">
              Nothing yet. You need at least one to shortlist on before you advertise.
            </p>
          }
        />
      </Panel>
      <Panel title="Who chooses">
        <div className="flex flex-col gap-4">
          <DataTable
            caption="The panel, and what each has scored"
            captionHidden
            columns={panelColumns}
            rows={vacancy.panel}
            rowKey={(row) => row.id}
            empty={<p className="text-body text-muted">Nobody is on the panel yet.</p>}
          />
          <SummaryList
            items={[
              {
                term: 'Scores needed at shortlisting',
                value: `${counted(vacancy.scorersNeeded, 'person', 'people')} for each candidate`,
              },
              {
                term: 'Referees each candidate names',
                value: vacancy.refereesWanted === 0 ? 'None' : String(vacancy.refereesWanted),
              },
              {
                term: 'While shortlisting',
                value: vacancy.blind
                  ? 'The panel is not told who candidates are'
                  : 'The panel sees who candidates are',
              },
              ...(hidden.length === 0
                ? []
                : [
                    {
                      term: 'Also hidden',
                      value: hidden.map(({ label }) => label).join(', '),
                    },
                  ]),
              {
                term: 'The scale',
                value: vacancy.scoreWords
                  .map((words, score) => `${String(score)}: ${words}`)
                  .join(', '),
              },
            ]}
          />
        </div>
      </Panel>
    </>
  );
}

function Interviews({
  vacancy,
  onSaved,
}: {
  vacancy: Vacancy;
  onSaved: (vacancy: Vacancy) => void;
}) {
  const write = useCan('people.vacancies.manage');
  const see = useCan('people.candidates.read');
  const [changing, setChanging] = useState(false);
  const live = vacancy.status !== 'cancelled';
  return (
    <>
      {see && <Times vacancy={vacancy} />}
      <Panel
        title="Questions to ask everyone"
        actions={
          write &&
          live &&
          !vacancy.appliedMyself &&
          !changing && (
            <Button
              onClick={() => {
                setChanging(true);
              }}
            >
              Change questions
            </Button>
          )
        }
      >
        {changing ? (
          <QuestionsForm
            vacancy={vacancy}
            onSaved={(next) => {
              setChanging(false);
              onSaved(next);
            }}
            onCancel={() => {
              setChanging(false);
            }}
          />
        ) : vacancy.appliedMyself ? (
          <p className="text-body text-muted">
            These are not shown to you, because you have applied for this job.
          </p>
        ) : vacancy.questions.length === 0 ? (
          <p className="text-body text-muted">
            None yet. Asking everyone the same questions keeps interviews fair, and the panel sees
            them beside the scores.
          </p>
        ) : (
          <ol className="flex list-decimal flex-col gap-3 ps-5 text-body text-ink">
            {vacancy.questions.map((question) => {
              const criterion = vacancy.criteria.find(({ id }) => id === question.criterionId);
              return (
                <li key={question.id}>
                  {question.words}
                  {criterion !== undefined && (
                    <span className="block text-sm text-muted">{`For: ${criterion.name}`}</span>
                  )}
                  {question.listenFor !== '' && (
                    <span className="block whitespace-pre-line text-sm text-muted">
                      {`Listen for: ${question.listenFor}`}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </Panel>
    </>
  );
}

function Times({ vacancy }: { vacancy: Vacancy }) {
  const manage = useCan('people.candidates.manage');
  const { state, retry } = useLoad(loadInterviews, vacancy.id);
  const [now] = useState(() => Date.now());
  const [newer, setNewer] = useState<SlotList | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <Panel
      title="Times"
      actions={
        manage &&
        vacancy.status !== 'cancelled' && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Add interview times
          </Button>
        )
      }
    >
      <WhenLoaded state={state} label="Loading interview times" retry={retry}>
        {(list) => (
          <>
            <InterviewTimes
              list={newer ?? list}
              now={now}
              onSaved={setNewer}
              empty="No interview times yet."
            />
            {adding && (
              <AddTimesDialog
                vacancy={vacancy}
                timeZone={list.timeZone}
                onSaved={(next) => {
                  setNewer(next);
                  setAdding(false);
                }}
                onClose={() => {
                  setAdding(false);
                }}
              />
            )}
          </>
        )}
      </WhenLoaded>
    </Panel>
  );
}

function History({ vacancyId }: { vacancyId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getVacancyHistory, { params: { vacancyId }, query }),
    [vacancyId],
  );
  return <RecordHistory load={load} what="this vacancy" />;
}

function Dialogs({
  vacancy,
  asking,
  onSaved,
  onClose,
  decide,
  paused,
}: {
  vacancy: Vacancy;
  asking: Asking;
  onSaved: (words: string) => (vacancy: Vacancy) => void;
  onClose: () => void;
  decide: (outcome: 'approve' | 'reject') => () => Promise<void>;
  /** While whoever decides confirms it is them. */
  paused: boolean;
}) {
  const navigate = useNavigate();
  const params = { vacancyId: vacancy.id };
  const status = async (to: 'open' | 'closed' | 'cancelled', goAhead: boolean) =>
    call(setVacancyStatus, { params, body: { status: to, goAhead } });
  switch (asking) {
    case 'ask':
      return (
        <ConfirmDialog
          title="Ask for approval?"
          description="Someone else decides. The job cannot change while they do, but you can take the request back."
          submit="Ask for approval"
          onClose={onClose}
          action={async () => {
            onSaved('Asked for approval.')(await call(askVacancyApproval, { params }));
          }}
        />
      );
    case 'take-back':
      return (
        <ConfirmDialog
          title="Take back the request for approval?"
          description="It goes back to a draft, so it can be changed."
          submit="Take back"
          onClose={onClose}
          action={async () => {
            onSaved('It is a draft again.')(await call(takeBackVacancyApproval, { params }));
          }}
        />
      );
    case 'approve':
      return (
        <ConfirmDialog
          title="Approve this vacancy?"
          description={`${counted(vacancy.posts, 'post', 'posts')}${formatSalary(vacancy) === '' ? '' : `, ${formatSalary(vacancy)}`}. It can then be advertised. Your decision is recorded under your name.`}
          submit="Approve vacancy"
          onClose={onClose}
          paused={paused}
          action={decide('approve')}
        />
      );
    case 'refuse':
      return (
        <ConfirmDialog
          title="Do not approve this vacancy?"
          description="It goes back to a draft, so it can be changed and asked for again. Your decision is recorded under your name."
          submit="Do not approve"
          tone="danger"
          onClose={onClose}
          paused={paused}
          action={decide('reject')}
        />
      );
    case 'advertise':
      return (
        <ConfirmDialog
          title="Advertise this job?"
          description="Anyone can read the advert on the portal and apply. Its form and what the panel is not told are fixed from then on."
          submit="Advertise job"
          onClose={onClose}
          action={async () => {
            onSaved('The job is on the portal.')(await status('open', false));
          }}
        />
      );
    case 'reopen':
      return (
        <ConfirmDialog
          title="Take applications again?"
          description={
            vacancy.siftFinishedAt === null
              ? 'The job goes back on the portal. Check the closing time first.'
              : 'The job goes back on the portal, and shortlisting starts again for whoever is still at it, so new candidates are treated as the first ones were.'
          }
          submit="Open again"
          onClose={onClose}
          action={async () => {
            onSaved('The job is taking applications again.')(await status('open', false));
          }}
        />
      );
    case 'close':
      return (
        <ConfirmDialog
          title="Close this job to applications?"
          description="It leaves the portal and nobody else can apply. The candidates you have are not affected."
          submit="Close to applications"
          onClose={onClose}
          action={async () => {
            onSaved('The job is closed to applications.')(await status('closed', false));
          }}
        />
      );
    case 'finish':
      return (
        <WarnedDialog
          title="Finish shortlisting?"
          description={`Scores are fixed, and the panel sees who everyone is. Do this once you have moved on those you want to interview. ${stillSifting(vacancy)}`}
          submit="Finish shortlisting"
          anyway="Finish anyway"
          onClose={onClose}
          action={async (goAhead) => {
            onSaved('Shortlisting is finished.')(
              await call(finishVacancySift, { params, body: { goAhead } }),
            );
          }}
        />
      );
    case 'cancel':
      return (
        <WarnedDialog
          title="Cancel this vacancy?"
          description="You will not be able to open it again. Its history and its candidates’ records are kept as your settings ask."
          submit="Cancel vacancy"
          tone="danger"
          anyway="Cancel it anyway"
          onClose={onClose}
          action={async (goAhead) => {
            onSaved('The vacancy is cancelled.')(await status('cancelled', goAhead));
          }}
        />
      );
    case 'copy':
      return (
        <ConfirmDialog
          title="Copy this vacancy?"
          description="Makes a new draft with the same job, criteria, panel and questions. No candidates come with it."
          submit="Copy vacancy"
          onClose={onClose}
          action={async () => {
            const made = await call(copyVacancy, { params });
            navigate(vacancyPath(made.id));
          }}
        />
      );
    case 'remove':
      return (
        <ConfirmDialog
          title="Remove this vacancy?"
          description="Nobody has applied for it. This cannot be undone."
          submit="Remove vacancy"
          tone="danger"
          onClose={onClose}
          action={async () => {
            await call(removeVacancy, { params });
            navigate(VACANCIES_PATH);
          }}
        />
      );
  }
}

/** Steps that cannot be taken back, so their buttons stand apart. */
const ends: ReadonlySet<Asking> = new Set(['refuse', 'cancel', 'remove']);

/** The steps open to this member now, the one to take next first. */
function useSteps(vacancy: Vacancy, now: number): readonly (readonly [Asking, string])[] {
  const write = useCan('people.vacancies.manage');
  const approve = useCan('people.vacancies.approve');
  const decide = useCan('platform.approvals.decide');
  const { status, approval } = vacancy;
  const over = vacancy.closesAt !== null && Date.parse(vacancy.closesAt) <= now;
  const steps: (readonly [Asking, string])[] = [];
  if (status === 'asked' && approve && decide && approval?.mine === false && !approval.decided) {
    steps.push(['approve', 'Approve'], ['refuse', 'Do not approve']);
  }
  if (!write) return steps;
  if (status === 'draft') {
    steps.push(
      vacancy.needsApproval ? ['ask', 'Ask for approval'] : ['advertise', 'Advertise job'],
    );
  }
  if (status === 'asked') steps.push(['take-back', 'Take back']);
  if (status === 'approved') steps.push(['advertise', 'Advertise job']);
  const toFinish = vacancy.applied > 0 && vacancy.siftFinishedAt === null;
  if (toFinish && (status === 'closed' || (status === 'open' && over))) {
    steps.push(['finish', 'Finish shortlisting']);
  }
  if (status === 'open') steps.push(['close', 'Close to applications']);
  if (status === 'closed') steps.push(['reopen', 'Open again']);
  steps.push(['copy', 'Copy']);
  if (vacancy.removable) steps.push(['remove', 'Remove']);
  else if (status !== 'cancelled') steps.push(['cancel', 'Cancel vacancy']);
  return steps;
}

function VacancyView({ initial }: { initial: Vacancy }) {
  const timeZone = useTenantTimeZone();
  const write = useCan('people.vacancies.manage');
  const see = useCan('people.candidates.read');
  const stepUp = useStepUp();
  const [now] = useState(() => Date.now());
  const [vacancy, setVacancy] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const steps = useSteps(vacancy, now);
  useRecordTitle(vacancy.title);
  const saved = (words: string) => (next: Vacancy) => {
    setVacancy(next);
    setSaid(words);
    setAsking(null);
  };
  const decide = (outcome: 'approve' | 'reject') => async () => {
    const decided = await stepUp.run(() =>
      call(decideVacancy, { params: { vacancyId: vacancy.id }, body: { outcome } }),
    );
    if (decided !== null) {
      saved(outcome === 'approve' ? 'Your approval is recorded.' : 'It is not approved.')(decided);
    }
  };
  const change =
    write && !vacancy.appliedMyself && vacancy.status !== 'cancelled' && vacancy.status !== 'asked';
  const next = nextFor(vacancy, now);
  const standing = vacancyStatusWords[vacancy.status];
  return (
    <>
      <PageHeader
        title={vacancy.title}
        eyebrow={<Tag tone={standing.tone}>{standing.label}</Tag>}
        description={[
          ...(vacancy.reference === '' ? [] : [vacancy.reference]),
          counted(vacancy.posts, 'post', 'posts'),
          ...(vacancy.place === '' ? [] : [vacancy.place]),
        ].join(', ')}
        breadcrumbs={[
          { label: 'Recruitment', to: RECRUITMENT_PATH },
          { label: 'Vacancies', to: VACANCIES_PATH },
          { label: vacancy.title },
        ]}
        actions={(vacancy.appliedMyself ? [] : steps).map(([step, label], index) => (
          <Button
            key={step}
            variant={
              ends.has(step)
                ? 'dangerOutline'
                : index === 0 && step !== 'copy'
                  ? 'primary'
                  : 'secondary'
            }
            onClick={() => {
              setAsking(step);
            }}
          >
            {label}
          </Button>
        ))}
      />
      <SaidNotice>{said}</SaidNotice>
      {next !== null && <Notice title={next.title}>{next.words}</Notice>}
      {vacancy.appliedMyself && (
        <Notice title="You have applied for this job">
          Someone else has to look after it. You are not shown its candidates, its interview
          questions or what the panel looks for.
        </Notice>
      )}
      {vacancy.hiddenFromMe && vacancy.applied > 0 && (
        <Notice title="Names are hidden from you">
          You are on the panel, and shortlisting is not finished. You see candidates by number until
          it is.
        </Notice>
      )}
      <Tabs
        label="Vacancy sections"
        tabs={[
          {
            id: 'standing',
            label: 'Where it stands',
            content: (
              <div className="flex flex-col gap-stack">
                <Standing vacancy={vacancy} timeZone={timeZone} />
              </div>
            ),
          },
          {
            id: 'job',
            label: 'The job',
            content: (
              <div className="flex flex-col gap-stack">
                <Job vacancy={vacancy} change={change && vacancy.status !== 'closed'} />
              </div>
            ),
          },
          {
            id: 'choosing',
            label: 'Criteria and panel',
            content: (
              <div className="flex flex-col gap-stack">
                <Choosing
                  vacancy={vacancy}
                  change={write && vacancy.status !== 'cancelled'}
                  onSaved={saved('The criteria and panel are saved.')}
                />
              </div>
            ),
          },
          ...(see
            ? [
                {
                  id: 'scores',
                  label: 'Scores',
                  content: (
                    <Section title="Scores">
                      <ScoreBoardPanel
                        vacancyId={vacancy.id}
                        first={
                          vacancy.siftFinishedAt !== null && vacancy.atInterview > 0
                            ? 'interview'
                            : 'sift'
                        }
                      />
                    </Section>
                  ),
                },
              ]
            : []),
          {
            id: 'interviews',
            label: 'Interviews',
            content: (
              <div className="flex flex-col gap-stack">
                <Interviews vacancy={vacancy} onSaved={saved('The questions are saved.')} />
              </div>
            ),
          },
          {
            id: 'history',
            label: 'History',
            content: <History key={vacancy.updatedAt} vacancyId={vacancy.id} />,
          },
        ]}
      />
      {asking !== null && (
        <Dialogs
          vacancy={vacancy}
          asking={asking}
          onSaved={saved}
          onClose={() => {
            setAsking(null);
          }}
          decide={decide}
          paused={stepUp.asking}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadVacancy, useParam('vacancyId'));
  return (
    <WhenLoaded state={state} label="Loading the vacancy" retry={retry}>
      {(vacancy) => <VacancyView key={vacancy.id} initial={vacancy} />}
    </WhenLoaded>
  );
}

export default function VacancyPage() {
  return (
    <Gate permission="people.vacancies.read" title="Vacancy">
      <Loaded />
    </Gate>
  );
}
