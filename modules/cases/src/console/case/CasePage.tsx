// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One case. What someone needs before they speak to the person is at the
// top on every tab: safe contact, open concerns and what is next. Every
// change on the page answers with the whole case, which replaces it here.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber, todayIn } from '@pixel-scientists/domain/platform';
import {
  EmptyState,
  Notice,
  PageHeader,
  RecordHistory,
  Tabs,
  useCan,
  useLoad,
  useTenantTimeZone,
  useWording,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { getCase, getCaseHistory, isLive } from '../../contracts/index.ts';
import type { Case } from '../../contracts/index.ts';
import { loadChoices } from '../loaders.ts';
import type { Choices } from '../loaders.ts';
import { CaseTags, Gate, LinkButton, useParam } from '../Page.tsx';
import { ALL_CASES_PATH, caseCopyPath, CASES_PATH, LOOK_UP_PATH } from '../paths.ts';
import { dueWords, flagWords, formatDay, formatMoment, labelOf } from '../words.ts';
import { Appointments } from './Appointments.tsx';
import { Assessments } from './Assessments.tsx';
import { Concerns } from './Concerns.tsx';
import { Documents } from './Documents.tsx';
import { NextSteps } from './NextSteps.tsx';
import { Notes } from './Notes.tsx';
import { People } from './People.tsx';
import { Plan } from './Plan.tsx';
import { Summary } from './Summary.tsx';

/** The case, or null for one that is not there or that the member cannot open. The API does not say which. */
async function readCase(caseId: string): Promise<Case | null> {
  try {
    return await call(getCase, { params: { caseId } });
  } catch (error) {
    if (error instanceof ProblemError && error.status === 404) return null;
    throw error;
  }
}

async function loadPage(caseId: string) {
  const [record, choices] = await Promise.all([readCase(caseId), loadChoices()]);
  return { record, choices };
}

/** What each part of the page is given. */
export interface PartProps {
  record: Case;
  choices: Choices;
  onChanged: (record: Case) => void;
  /** Reads the case again, after a change that answers with nothing. */
  reload: () => Promise<void>;
}

function Alerts({ record, choices }: { record: Case; choices: Choices }) {
  const zone = useTenantTimeZone();
  const open = record.flags.filter(({ endedOn }) => endedOn === null);
  const serious = open.filter(({ level }) => level !== 'note');
  return (
    <>
      {record.emergencyUntil !== null && (
        <Notice
          tone="warning"
          icon="lock"
          title={`You opened this in an emergency, until ${formatMoment(record.emergencyUntil, zone)}`}
        >
          <p>
            You can read it and change nothing. Everything you open is recorded and will be checked
            by someone else.
          </p>
        </Notice>
      )}
      {record.erased && (
        <Notice title="The person has been erased from this case">
          <p>Only its dates, service and how it ended are kept, for the figures.</p>
        </Notice>
      )}
      {serious.map((flag) => (
        <Notice
          key={flag.id}
          tone={flag.level === 'serious' ? 'danger' : 'warning'}
          title={`${flagWords[flag.level].label}: ${labelOf(choices.lists, 'flagKinds', flag.kind)}`}
        >
          <p className="whitespace-pre-line wrap-anywhere">{flag.detail}</p>
        </Notice>
      ))}
      {record.client !== null && record.client.contactAdvice !== '' && (
        <Notice tone="info" title="How to contact them safely">
          <p className="whitespace-pre-line wrap-anywhere">{record.client.contactAdvice}</p>
        </Notice>
      )}
    </>
  );
}

function described(record: Case, today: string): string {
  const parts = [`Referred ${formatDay(record.referredOn)}`];
  if (record.openedOn !== null) parts.push(`started ${formatDay(record.openedOn)}`);
  if (record.closedOn !== null) parts.push(`ended ${formatDay(record.closedOn)}`);
  if (record.reviewOn !== null && isLive(record.state)) {
    const due = dueWords(record.reviewOn, today);
    parts.push(`review ${due.late ? due.text : due.text.replace(/^D/, 'd')}`);
  }
  return `${parts.join(', ')}.`;
}

function CaseView({ record, choices, onChanged, reload }: PartProps) {
  const zone = useTenantTimeZone();
  const allocate = useCan('cases.cases.allocate');
  const history = useCallback(
    (query: Parameters<typeof call<typeof getCaseHistory>>[1]['query']) =>
      call(getCaseHistory, { params: { caseId: record.id }, query }),
    [record.id],
  );
  const part: PartProps = { record, choices, onChanged, reload };
  const openFlags = record.flags.filter(({ endedOn }) => endedOn === null).length;
  const waitingCopies = record.copyRequests.filter(({ state }) => state === 'waiting').length;
  const withCount = (label: string, count: number) =>
    count === 0 ? label : `${label} (${formatNumber(count)})`;
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Case Management', to: CASES_PATH },
          { label: 'All cases', to: ALL_CASES_PATH },
          { label: record.reference },
        ]}
        eyebrow={`${record.reference}, ${record.service.name ?? 'a service'}`}
        title={record.erased ? record.reference : record.clientName}
        description={
          <>
            <span className="block">{described(record, todayIn(zone))}</span>
            <span className="mt-1 block">
              <CaseTags row={record} />
            </span>
          </>
        }
        actions={<NextSteps {...part} />}
      />
      <Alerts record={record} choices={choices} />
      {waitingCopies > 0 && allocate && (
        <Notice
          tone="warning"
          title="They have asked for a copy of what you hold"
          action={<LinkButton to={caseCopyPath(record.id)}>Read the copy</LinkButton>}
        >
          <p>Read it before it goes, and say whether it was given.</p>
        </Notice>
      )}
      <Tabs
        label="Parts of this case"
        tabs={[
          { id: 'summary', label: 'Summary', content: <Summary {...part} /> },
          ...(record.erased
            ? []
            : [
                {
                  id: 'notes',
                  label: withCount('Notes', record.noteCount),
                  content: <Notes {...part} />,
                },
                {
                  id: 'plan',
                  label: withCount('Plan', record.goals.length),
                  content: <Plan {...part} />,
                },
                {
                  id: 'appointments',
                  label: withCount('Appointments', record.appointments.length),
                  content: <Appointments {...part} />,
                },
                {
                  id: 'concerns',
                  label: withCount('Concerns', openFlags),
                  content: <Concerns {...part} />,
                },
                {
                  id: 'assessments',
                  label: withCount('Assessments', record.assessments.length),
                  content: <Assessments {...part} />,
                },
                {
                  id: 'documents',
                  label: withCount('Documents', record.documents.length),
                  content: <Documents {...part} />,
                },
              ]),
          { id: 'people', label: 'Who can open it', content: <People {...part} /> },
        ]}
      />
      <RecordHistory
        load={history}
        what="this case"
        about="Every change to this case and every time somebody read it, with who and when."
      />
    </>
  );
}

function Missing() {
  const lookUp = useCan('cases.records.restrict');
  const wording = useWording();
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Case Management', to: CASES_PATH }, { label: 'Case' }]}
        title="Case"
      />
      <EmptyState
        title="There is no case here that you can open"
        action={
          lookUp ? (
            <LinkButton to={LOOK_UP_PATH}>Find a restricted case</LinkButton>
          ) : (
            <LinkButton to={ALL_CASES_PATH}>See the cases you can open</LinkButton>
          )
        }
      >
        <p>
          {`The address may be wrong, or the case may be kept to other people. If you work with this ${wording('case.client').toLowerCase()}, ask whoever manages cases to put you on it.`}
        </p>
      </EmptyState>
    </>
  );
}

/** Holds the case, so that a change shows without the page, and the open tab, starting again. */
function Held({ first, choices }: { first: Case | null; choices: Choices }) {
  const [record, setRecord] = useState(first);
  if (record === null) return <Missing />;
  return (
    <CaseView
      record={record}
      choices={choices}
      onChanged={setRecord}
      reload={async () => {
        setRecord(await readCase(record.id));
      }}
    />
  );
}

function Loader({ caseId }: { caseId: string }) {
  const { state, retry } = useLoad(loadPage, caseId);
  return (
    <>
      {state.status !== 'ready' && <PageHeader title="Case" />}
      <WhenLoaded state={state} label="Loading the case" retry={retry}>
        {({ record, choices }) => <Held first={record} choices={choices} />}
      </WhenLoaded>
    </>
  );
}

export default function CasePage() {
  const caseId = useParam('caseId');
  return (
    <Gate permission="cases.cases.read" title="Case">
      <Loader key={caseId} caseId={caseId} />
    </Gate>
  );
}
