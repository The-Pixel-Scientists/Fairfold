// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything held about one person on one case, laid out to be read by the
// person who decides whether it goes to them, and then printed. The parts
// that name somebody else are marked, since those may have to come out.

import { call } from '@pixel-scientists/domain/api';
import { visibleFields } from '@pixel-scientists/domain/forms';
import {
  AnswerView,
  Button,
  Notice,
  PageHeader,
  Panel,
  RadioGroup,
  SummaryList,
  Tag,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { copyExemptions, decideCaseCopy, getCaseCopy } from '../../contracts/index.ts';
import type {
  Case,
  CaseCopy,
  CaseLists,
  CopyExemption,
  CopyRequest,
} from '../../contracts/index.ts';
import { lastField, naming } from '../forms.ts';
import { loadLists } from '../loaders.ts';
import { FormDialog, Gate, nameOf, useParam } from '../Page.tsx';
import { casePath, CASES_PATH } from '../paths.ts';
import {
  appointmentWords,
  counted,
  exemptionWords,
  flagWords,
  formatDay,
  formatMoment,
  goalWords,
  labelOf,
  reminderWords,
  resultWords,
} from '../words.ts';
import { helpers } from './answers.ts';

async function loadCopy(caseId: string) {
  const [copy, lists] = await Promise.all([call(getCaseCopy, { params: { caseId } }), loadLists()]);
  return { copy, lists };
}

function DecideDialog({
  record,
  request,
  release,
  onDecided,
  onClose,
}: {
  record: Case;
  request: CopyRequest;
  release: boolean;
  onDecided: (record: Case) => void;
  onClose: () => void;
}) {
  const [exemption, setExemption] = useState<CopyExemption | ''>('');
  const form = useSubmit(
    ['exemption'],
    naming(lastField, async () => {
      onDecided(
        await call(decideCaseCopy, {
          params: { caseId: record.id, requestId: request.id },
          body: {
            release,
            // An empty choice is refused by the contract, beside its question.
            exemption: release || exemption === '' ? null : exemption,
          },
        }),
      );
      onClose();
    }),
  );
  return (
    <FormDialog
      title={release ? 'Record that they were given the copy' : 'Record that it is withheld'}
      description={
        release
          ? 'Fairfold sends nothing. Do this once the copy is in their hands, by a way that is safe for them.'
          : 'Take advice first if you are unsure. Tell them that you have refused, and why, unless saying so would cause the harm you are avoiding.'
      }
      submit={release ? 'It was given' : 'It is withheld'}
      form={form}
      onClose={onClose}
    >
      {!release && (
        <RadioGroup
          id="exemption"
          name="exemption"
          legend="Why the law lets you withhold it"
          value={exemption}
          onValueChange={(next) => {
            setExemption(next as CopyExemption);
          }}
          options={copyExemptions.map((value) => ({ value, label: exemptionWords[value] }))}
          error={form.errorFor('exemption')}
        />
      )}
    </FormDialog>
  );
}

function Requests({ first }: { first: Case }) {
  const zone = useTenantTimeZone();
  const [record, setRecord] = useState(first);
  const [asked, setAsked] = useState<{ request: CopyRequest; release: boolean } | null>(null);
  if (record.copyRequests.length === 0) return null;
  return (
    <Panel title="Requests for this copy" className="print:hidden">
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {record.copyRequests.map((request) => (
          <li
            key={request.id}
            className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
          >
            {request.state === 'waiting' ? (
              <>
                <span className="text-ink">{`They must have an answer by ${formatDay(request.dueOn)}`}</span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    onClick={() => {
                      setAsked({ request, release: true });
                    }}
                  >
                    It was given
                  </Button>
                  <Button
                    onClick={() => {
                      setAsked({ request, release: false });
                    }}
                  >
                    Withhold it
                  </Button>
                </span>
              </>
            ) : request.state === 'erased' ? (
              <span className="text-ink">Their details were erased before it was answered</span>
            ) : (
              <>
                <span className="text-ink">
                  {request.state === 'released'
                    ? 'Given to them'
                    : `Withheld: ${request.exemption === null ? '' : exemptionWords[request.exemption].toLowerCase()}`}
                </span>
                <span className="text-sm text-muted">
                  {`${nameOf(request.decidedBy)}, ${request.decidedAt === null ? '' : formatMoment(request.decidedAt, zone)}`}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {asked !== null && (
        <DecideDialog
          record={record}
          {...asked}
          onDecided={setRecord}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
    </Panel>
  );
}

function About({ record, lists }: { record: Case; lists: CaseLists }) {
  const { client } = record;
  const rows: [string, string][] = [
    ['Name', client === null ? '' : `${client.givenName} ${client.familyName}`.trim()],
    ['Likes to be called', client?.knownAs ?? ''],
    ['Pronouns', client?.pronouns ?? ''],
    ['Date of birth', client === null || client.bornOn === null ? '' : formatDay(client.bornOn)],
    ['Phone', client?.phone ?? ''],
    ['Email', client?.email ?? ''],
    ['Reminders by email', client?.emailReminders === true ? 'Agreed to' : ''],
    ['Address', client?.address ?? ''],
    ['Language', client?.language ?? ''],
    ['How to contact them safely', client?.contactAdvice ?? ''],
    ['In an emergency', client?.emergencyContact ?? ''],
    ['Service', record.service.name ?? ''],
    ['Referred', formatDay(record.referredOn)],
    ['Came from', labelOf(lists, 'sources', record.source)],
    ['Referred by', [record.referrer, record.referrerContact].filter(Boolean).join(', ')],
    ['Why', record.reason],
    ['Started', record.openedOn === null ? '' : formatDay(record.openedOn)],
    ['Ended', record.closedOn === null ? '' : formatDay(record.closedOn)],
    [
      'Why it ended',
      record.endReason === null
        ? ''
        : labelOf(
            lists,
            record.state === 'declined' ? 'declineReasons' : 'endReasons',
            record.endReason,
          ),
    ],
    // One that is open again shows its last ending below, with the others.
    ['Summary', record.closedOn === null ? '' : record.endSummary],
  ];
  return (
    <Panel title="About them, and the referral">
      <SummaryList
        items={rows
          .filter(([, value]) => value !== '')
          .map(([term, value]) => ({
            term,
            value: <span className="whitespace-pre-line wrap-anywhere">{value}</span>,
          }))}
      />
    </Panel>
  );
}

const list = 'flex flex-col divide-y divide-divider';

function Everything({ copy, lists }: { copy: CaseCopy; lists: CaseLists }) {
  const zone = useTenantTimeZone();
  const { case: record, notes, assessments } = copy;
  return (
    <>
      <About record={record} lists={lists} />
      {record.flags.length > 0 && (
        <Panel title="Concerns">
          <ul role="list" className={list}>
            {record.flags.map((flag) => (
              <li key={flag.id} className="flex flex-col gap-1 py-3">
                <span className="font-semibold text-ink">
                  {`${labelOf(lists, 'flagKinds', flag.kind)}, ${flagWords[flag.level].label.toLowerCase()}`}
                </span>
                <span className="whitespace-pre-line wrap-anywhere text-ink">{flag.detail}</span>
                <span className="text-sm text-muted">
                  {`Raised ${formatMoment(flag.raisedAt, zone)}${flag.endedOn === null ? '' : `, ended ${formatDay(flag.endedOn)}: ${flag.endNote}`}`}
                </span>
                {flag.earlier.map((said) => (
                  <span key={said.id} className="whitespace-pre-line wrap-anywhere text-ink">
                    {`Until ${formatMoment(said.changedAt, zone)} it said: ${labelOf(lists, 'flagKinds', said.kind)}, ${flagWords[said.level].label.toLowerCase()}. ${said.detail}`}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {record.goals.length > 0 && (
        <Panel title="Plan">
          <ul role="list" className={list}>
            {record.goals.map((goal) => (
              <li key={goal.id} className="flex flex-col gap-1 py-3">
                <span className="font-semibold text-ink">
                  {`${goal.title} (${goalWords[goal.state].label.toLowerCase()})`}
                </span>
                {goal.detail !== '' && (
                  <span className="whitespace-pre-line wrap-anywhere text-ink">{goal.detail}</span>
                )}
                {goal.actions.map((action) => (
                  <span key={action.id} className="text-ink">
                    {`${action.title}${action.doneOn === null ? '' : `, done ${formatDay(action.doneOn)}`}`}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {record.outcomes.length > 0 && record.closedOn !== null && (
        <Panel title="What was reached">
          <SummaryList
            items={record.outcomes.map((outcome) => ({
              term: outcome.name,
              value: `${resultWords[outcome.result].label}${outcome.note === '' ? '' : `. ${outcome.note}`}`,
            }))}
          />
        </Panel>
      )}
      {record.earlierClosings.length > 0 && (
        <Panel title="How it ended before">
          <ul role="list" className={list}>
            {record.earlierClosings.map((closing) => (
              <li key={closing.id} className="flex flex-col gap-1 py-3 text-ink">
                <span className="font-semibold">
                  {[
                    formatDay(closing.closedOn),
                    closing.reason === null ? '' : labelOf(lists, 'endReasons', closing.reason),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
                {closing.summary !== '' && (
                  <span className="whitespace-pre-line wrap-anywhere">{closing.summary}</span>
                )}
                {closing.outcomes.map((outcome) => (
                  <span key={outcome.outcomeId} className="whitespace-pre-line wrap-anywhere">
                    {`${outcome.name}: ${resultWords[outcome.result].label.toLowerCase()}${outcome.note === '' ? '' : `. ${outcome.note}`}`}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {record.appointments.length > 0 && (
        <Panel title="Appointments">
          <ul role="list" className={list}>
            {record.appointments.map((one) => (
              <li key={one.id} className="py-2 text-ink">
                {[
                  `${formatMoment(one.startsAt, zone)}, ${labelOf(lists, 'appointmentKinds', one.kind)}, ${appointmentWords[one.state].label.toLowerCase()}`,
                  reminderWords(one, zone),
                  one.note,
                ]
                  .filter(Boolean)
                  .join('. ')}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {assessments.map((assessment) => (
        <Panel key={assessment.id} title={`${assessment.name}, ${formatDay(assessment.doneOn)}`}>
          <AnswerView
            sections={assessment.definition.sections}
            visible={visibleFields(assessment.definition, assessment.answers)}
            answers={assessment.answers}
            helpers={helpers}
          />
        </Panel>
      ))}
      <Panel title="Notes">
        {notes.length === 0 ? (
          <p className="text-body text-muted">There are none.</p>
        ) : (
          <ul role="list" className={list}>
            {notes.map((note) => (
              <li key={note.id} className="flex flex-col gap-1 py-3">
                <span className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                  {`${formatMoment(note.happenedAt, zone)}, ${labelOf(lists, 'contactKinds', note.kind)}`}
                  {note.namesOthers && <Tag tone="warning">About someone else too</Tag>}
                  {note.correctedById !== null && <Tag>Corrected by a later note</Tag>}
                </span>
                <span className="whitespace-pre-line wrap-anywhere text-ink">{note.body}</span>
                <span className="text-sm text-muted">{nameOf(note.writtenBy)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {record.documents.length > 0 && (
        <Panel title="Documents">
          <p className="pb-2 text-body text-muted">
            Open each from the case and add it to what you give them.
          </p>
          <ul role="list" className={list}>
            {record.documents.map((document) => (
              <li key={document.id} className="py-2 text-ink">
                {`${document.title}, ${labelOf(lists, 'documentKinds', document.kind).toLowerCase()}, added ${formatMoment(document.addedAt, zone)}`}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

function Copy({ caseId }: { caseId: string }) {
  const zone = useTenantTimeZone();
  const { state, retry } = useLoad(loadCopy, caseId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Copy of a case" />}
      <WhenLoaded state={state} label="Putting the copy together" retry={retry}>
        {({ copy, lists }) => {
          const others = copy.notes.filter(({ namesOthers }) => namesOthers).length;
          return (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Case Management', to: CASES_PATH },
                  { label: copy.case.reference, to: casePath(caseId) },
                  { label: 'Copy' },
                ]}
                title={`Everything held on case ${copy.case.reference}`}
                description={`As it stood ${formatMoment(copy.madeAt, zone)}. Making this copy is recorded on the case.`}
                actions={
                  <span className="print:hidden">
                    <Button
                      onClick={() => {
                        window.print();
                      }}
                    >
                      Print or save as a PDF
                    </Button>
                  </span>
                }
              />
              <Notice
                tone="warning"
                title="Read all of it before you give it to them"
                className="print:hidden"
              >
                <p>
                  {others === 0
                    ? 'No note is marked as being about someone else, but look for other people’s details all the same.'
                    : `${counted(others, 'note is', 'notes are')} marked as being about someone else too. Take out what is theirs, unless they agree or it is fair to share it.`}{' '}
                  Leave out anything that could cause serious harm to the person or to someone else.
                </p>
              </Notice>
              <Requests first={copy.case} />
              <Everything copy={copy} lists={lists} />
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

export default function CopyPage() {
  const caseId = useParam('caseId');
  return (
    <Gate permission="cases.cases.allocate" title="Copy of a case">
      <Copy key={caseId} caseId={caseId} />
    </Gate>
  );
}
