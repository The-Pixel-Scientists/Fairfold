// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recruitment's landing page: what is waiting for someone, each linked to
// the list it counts, then the jobs, candidates and interviews to start with.

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  Link,
  PageHeader,
  Panel,
  Stats,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { count, LinkButton, SetUp, WaitingList } from '@pixel-scientists/ui/tool';
import type { WaitingItem } from '@pixel-scientists/ui/tool';

import { setUpRecruitment } from '../contracts/index.ts';
import type { Overview } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import { Gate } from './Page.tsx';
import {
  CANDIDATES_PATH,
  INTERVIEWS_PATH,
  NEW_CANDIDATE_PATH,
  NEW_VACANCY_PATH,
  RECRUITMENT_SETTINGS_PATH,
  SCORING_PATH,
  VACANCIES_PATH,
} from './paths.ts';
import { SectionNav } from './SectionNav.tsx';
import { candidateColumns, slotColumns, vacancyColumns } from './tables.tsx';

function Start({ onDone }: { onDone: () => void }) {
  return (
    <SetUp
      title="Set recruitment up"
      may={useCan('people.settings.manage')}
      waiting={{
        title: 'Recruitment is not set up yet',
        words:
          'Someone who may change Recruitment’s settings needs to set it up first. Then vacancies and candidates appear here.',
      }}
      start={() => call(setUpRecruitment, {})}
      onDone={onDone}
    >
      <p>
        Fairfold suggests stages from shortlisting to hired, a scale to score on, who must approve a
        vacancy and how long candidates’ records are kept. Shortlisting hides names to begin with.
        All of it is yours to change in Settings, before or after you start.
      </p>
    </SetUp>
  );
}

const waitingOf = ({ waiting }: Overview): readonly WaitingItem[] => [
  { to: SCORING_PATH, label: 'Candidates for you to score', n: waiting.mine },
  { to: `${VACANCIES_PATH}?status=asked`, label: 'Vacancies to approve', n: waiting.toApprove },
  {
    to: `${VACANCIES_PATH}?status=approved`,
    label: 'Vacancies ready to advertise',
    n: waiting.toAdvertise,
  },
  { to: `${CANDIDATES_PATH}?standing=sift`, label: 'Candidates to shortlist', n: waiting.toSift },
  {
    to: `${VACANCIES_PATH}?status=closed`,
    label: 'Jobs closed with shortlisting to finish',
    n: waiting.siftToFinish,
  },
  {
    to: `${CANDIDATES_PATH}?standing=interview`,
    label: 'At interview with no time yet',
    n: waiting.noSlot,
  },
  { to: INTERVIEWS_PATH, label: 'Interviews with who came to record', n: waiting.attendance },
  {
    to: `${CANDIDATES_PATH}?standing=offer`,
    label: 'Offers waiting for an answer',
    n: waiting.offersToAnswer,
  },
  {
    to: `${CANDIDATES_PATH}?standing=hired`,
    label: 'Checks to see before someone starts',
    n: waiting.checksToSee,
  },
  {
    to: `${CANDIDATES_PATH}?standing=reference`,
    label: 'References to read',
    n: waiting.referencesToRead,
  },
  {
    to: `${CANDIDATES_PATH}?standing=open`,
    label: 'Closed jobs with candidates not told the outcome',
    n: waiting.noOutcome,
  },
];

function FirstSteps() {
  const write = useCan('people.vacancies.manage');
  const configure = useCan('people.settings.manage');
  return (
    <Panel title="Start here">
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-body text-ink">
        {configure && (
          <li>
            <Link to={RECRUITMENT_SETTINGS_PATH}>Check the stages, scores and lists</Link> use your
            organisation’s words.
          </li>
        )}
        {write && (
          <li>
            <Link to={NEW_VACANCY_PATH}>Make a vacancy</Link>, say what you are looking for and who
            is on the panel, then ask for approval.
          </li>
        )}
        <li>Once it is approved, advertise it. People can then apply on the portal.</li>
      </ol>
    </Panel>
  );
}

function Ready({ overview }: { overview: Overview }) {
  const see = useCan('people.candidates.read');
  const { now, timeZone, vacancies, candidates, interviews, waiting } = overview;
  return (
    <>
      <Stats
        label="Recruitment now"
        items={[
          {
            label: 'Jobs taking applications',
            value: <Link to={`${VACANCIES_PATH}?status=open`}>{count(now.openVacancies)}</Link>,
          },
          {
            label: 'Candidates still in it',
            value: see ? (
              <Link to={`${CANDIDATES_PATH}?standing=open`}>{count(now.candidates)}</Link>
            ) : (
              count(now.candidates)
            ),
          },
          {
            label: 'Interviews in the next week',
            value: see ? (
              <Link to={INTERVIEWS_PATH}>{count(now.interviewsThisWeek)}</Link>
            ) : (
              count(now.interviewsThisWeek)
            ),
          },
          {
            label: 'Offers out',
            value: see ? (
              <Link to={`${CANDIDATES_PATH}?standing=offer`}>{count(now.offersOut)}</Link>
            ) : (
              count(now.offersOut)
            ),
          },
        ]}
      />
      {vacancies.length === 0 && now.candidates === 0 && <FirstSteps />}
      <Panel title="What needs doing">
        <WaitingList items={waitingOf(overview)} />
        {waiting.clearing > 0 && (
          <p className="mt-3 text-sm text-muted">
            {`${count(waiting.clearing)} ${waiting.clearing === 1 ? 'candidate’s record is' : 'candidates’ records are'} due to be deleted in the next month, as your settings ask.`}
          </p>
        )}
      </Panel>
      {vacancies.length > 0 && (
        <Panel title="Jobs being filled" actions={<Link to={VACANCIES_PATH}>All vacancies</Link>}>
          <DataTable
            caption="Jobs being advertised or chosen for, soonest to close first"
            captionHidden
            columns={vacancyColumns(timeZone, see)}
            rows={vacancies}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {candidates.length > 0 && (
        <Panel
          title="Waiting longest to hear"
          actions={<Link to={CANDIDATES_PATH}>All candidates</Link>}
        >
          <DataTable
            caption="Candidates who have waited longest at their stage"
            captionHidden
            columns={candidateColumns(timeZone)}
            rows={candidates}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      {interviews.length > 0 && (
        <Panel title="Next interviews" actions={<Link to={INTERVIEWS_PATH}>All interviews</Link>}>
          <DataTable
            caption="The next interviews"
            captionHidden
            columns={slotColumns(timeZone)}
            rows={interviews}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
    </>
  );
}

function Body() {
  const { state, retry } = useLoad(loadOverview);
  return (
    <WhenLoaded state={state} label="Loading recruitment" retry={retry}>
      {(overview) => (overview.setUp ? <Ready overview={overview} /> : <Start onDone={retry} />)}
    </WhenLoaded>
  );
}

export default function OverviewPage() {
  const write = useCan('people.vacancies.manage');
  const manage = useCan('people.candidates.manage');
  return (
    <Gate permission="people.vacancies.read" title="Recruitment">
      <PageHeader
        title="Recruitment"
        description="The jobs you are filling, who has applied, and what is waiting for someone."
        actions={
          <>
            {manage && <LinkButton to={NEW_CANDIDATE_PATH}>Add a candidate</LinkButton>}
            {write && <LinkButton to={NEW_VACANCY_PATH}>Make a vacancy</LinkButton>}
          </>
        }
      >
        <SectionNav />
      </PageHeader>
      <Body />
    </Gate>
  );
}
