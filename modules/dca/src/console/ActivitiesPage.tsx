// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  Tag,
  useCan,
  useLoad,
  usePagedList,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, NoticeTone, PagedList } from '@pixel-scientists/ui';

import { comingKindLabels, projectShowLabels, projectShows } from '../contracts/index.ts';
import type { Coming, DcaOverview, ProjectRow } from '../contracts/index.ts';
import { loadLanding } from './loaders.ts';
import {
  ActivitiesScreen,
  Amount,
  FigureStats,
  Left,
  LinkButton,
  None,
  Nothing,
} from './parts.tsx';
import {
  ACTIVITIES_PATH,
  BUYING_PATH,
  contractPath,
  CONTRACTS_PATH,
  NEW_PROJECT_PATH,
  projectPath,
  REPORT_PATH,
  SETTINGS_PATH,
  SUPPORT_PATH,
} from './paths.ts';
import { SpendingMonths } from './SpendingMonths.tsx';
import { count, formatDate, money, personName, phaseTones } from './words.ts';

const TITLE = 'Activities';

interface Step {
  key: keyof DcaOverview['todo'];
  tone: NoticeTone;
  /** What one and several of them are. */
  one: string;
  other: string;
  detail: string;
  to: string;
  link: string;
}

/** What someone may need to look at, the most pressing first. */
const steps: readonly Step[] = [
  {
    key: 'projectsOver',
    tone: 'danger',
    one: 'project is over budget',
    other: 'projects are over budget',
    detail: 'More is spent and agreed than its budget.',
    to: `${ACTIVITIES_PATH}?show=over`,
    link: 'See which',
  },
  {
    key: 'contractsOver',
    tone: 'danger',
    one: 'contract is past its last day',
    other: 'contracts are past their last day',
    detail: 'Record that it ended, or change its last day if it was extended.',
    to: `${CONTRACTS_PATH}?show=over`,
    link: 'Open the contracts',
  },
  {
    key: 'projectsLate',
    tone: 'warning',
    one: 'project has a late milestone',
    other: 'projects have a late milestone',
    detail: 'Say when it was reached, or give it a new day.',
    to: `${ACTIVITIES_PATH}?show=late`,
    link: 'See which',
  },
  {
    key: 'contractsLate',
    tone: 'warning',
    one: 'contract has a late payment',
    other: 'contracts have a late payment',
    detail: 'The day it was due has passed and it is not recorded as paid.',
    to: `${CONTRACTS_PATH}?show=late`,
    link: 'Open the contracts',
  },
  {
    key: 'purchasesWaiting',
    tone: 'warning',
    one: 'purchase is waiting for approval',
    other: 'purchases are waiting for approval',
    detail: 'Someone other than whoever asked has to approve the supplier.',
    to: `${BUYING_PATH}?show=waiting`,
    link: 'Open buying',
  },
  {
    key: 'purchasesApproved',
    tone: 'info',
    one: 'purchase is approved with no contract',
    other: 'purchases are approved with no contract',
    detail: 'Record the contract so the project counts what it owes.',
    to: `${BUYING_PATH}?show=approved`,
    link: 'Record the contracts',
  },
  {
    key: 'contractsEnding',
    tone: 'info',
    one: 'contract is ending soon',
    other: 'contracts are ending soon',
    detail: 'Decide whether to renew, replace or let it finish while there is still time.',
    to: `${CONTRACTS_PATH}?show=ending`,
    link: 'Open the contracts',
  },
  {
    key: 'projectsUnbudgeted',
    tone: 'info',
    one: 'project has no budget',
    other: 'projects have no budget',
    detail: 'Until it has one, nothing shows when it spends too much.',
    to: `${ACTIVITIES_PATH}?show=unbudgeted`,
    link: 'See which',
  },
  {
    key: 'projectsUnreported',
    tone: 'info',
    one: 'project has no charitable activity',
    other: 'projects have no charitable activity',
    detail: 'The report on charitable activities cannot place what it spends.',
    to: `${ACTIVITIES_PATH}?show=unreported`,
    link: 'See which',
  },
];

function Todo({ todo }: { todo: DcaOverview['todo'] }) {
  const open = steps.filter((step) => todo[step.key] > 0);
  if (open.length === 0) return null;
  return (
    <section aria-labelledby="activities-steps" className="flex flex-col gap-3">
      <h2 id="activities-steps" className="text-lg font-semibold tracking-tight text-ink">
        What needs doing
      </h2>
      <ul className="grid gap-2 lg:grid-cols-2">
        {open.map((step) => (
          <li key={step.key}>
            <Notice
              tone={step.tone}
              title={count(todo[step.key], step.one, step.other)}
              action={<Link to={step.to}>{step.link}</Link>}
            >
              {step.detail}
            </Notice>
          </li>
        ))}
      </ul>
    </section>
  );
}

const comingColumns: readonly Column<Coming>[] = [
  {
    key: 'on',
    header: 'Date',
    cell: (row) => (
      <>
        {formatDate(row.on)} {row.late && <Tag tone="danger">Late</Tag>}
      </>
    ),
  },
  {
    key: 'title',
    header: 'What',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-48 whitespace-normal">
        <Link
          to={row.kind === 'milestone' ? projectPath(row.recordId) : contractPath(row.recordId)}
        >
          {row.title}
        </Link>
        <span className="block text-sm font-normal text-muted">{row.about}</span>
      </span>
    ),
  },
  { key: 'kind', header: 'Kind', cell: (row) => comingKindLabels[row.kind] },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (row) =>
      row.amountMinor === null || row.currency === null ? (
        <None />
      ) : (
        money(row.amountMinor, row.currency)
      ),
  },
];

/** A project's row, wherever projects are listed. */
export const projectColumns: readonly Column<ProjectRow>[] = [
  {
    key: 'name',
    header: 'Project',
    rowHeader: true,
    cell: (project) => (
      <span className="block min-w-56 whitespace-normal">
        <Link to={projectPath(project.id)}>{project.name}</Link>
        <span className="block text-sm font-normal text-muted">
          {project.reference}, {project.kind.label}
        </span>
        {project.lead !== null && (
          <span className="block text-sm font-normal text-muted">
            Led by {personName(project.lead)}
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'stage',
    header: 'Stage',
    cell: (project) =>
      project.closedAt === null ? (
        <Tag tone={phaseTones[project.stage.phase]}>{project.stage.label}</Tag>
      ) : (
        <Tag tone="neutral">Closed</Tag>
      ),
  },
  {
    key: 'next',
    header: 'Next milestone',
    cell: (project) =>
      project.next === null ? (
        <None />
      ) : (
        <span className="block min-w-40 whitespace-normal">
          {project.next.name}
          <span className="block text-sm text-muted">
            {project.next.late ? <Tag tone="danger">Late</Tag> : null}{' '}
            {formatDate(project.next.dueOn)}
          </span>
        </span>
      ),
  },
  {
    key: 'budget',
    header: 'Budget',
    align: 'end',
    cell: ({ figures, currency }) => <Amount minor={figures.budgetMinor} currency={currency} />,
  },
  {
    key: 'spent',
    header: 'Spent',
    align: 'end',
    cell: ({ figures, currency }) => money(figures.spentMinor, currency),
  },
  {
    key: 'promised',
    header: 'Agreed',
    align: 'end',
    cell: ({ figures, currency }) => money(figures.promisedMinor, currency),
  },
  {
    key: 'left',
    header: 'Left',
    align: 'end',
    cell: ({ figures, currency }) => <Left figures={figures} currency={currency} />,
  },
];

function GettingStarted({ canManage }: { canManage: boolean }) {
  return (
    <EmptyState
      title="Add your first project"
      headingLevel="h2"
      action={
        canManage ? (
          <LinkButton to={NEW_PROJECT_PATH} variant="primary">
            Add a project
          </LinkButton>
        ) : undefined
      }
    >
      <p>
        A project is work your organisation does itself, beside the grants it makes. Give it a plan,
        a budget and people, and this page then shows what it costs, what it has agreed to pay and
        what is late.
      </p>
      {!canManage && <p>Someone who runs projects at your organisation can do this.</p>}
    </EmptyState>
  );
}

function Activities({
  loaded: { overview, list: found, words },
  list,
}: {
  loaded: Awaited<ReturnType<typeof loadLanding>>;
  list: PagedList;
}) {
  const canManage = useCan('dca.projects.manage');
  if (overview.openProjects === 0 && found.total === 0 && list.key === '') {
    return <GettingStarted canManage={canManage} />;
  }
  return (
    <>
      {overview.totals.map((totals) => (
        <section
          key={totals.currency}
          aria-labelledby={`totals-${totals.currency}`}
          className="flex flex-col gap-3"
        >
          <h2
            id={`totals-${totals.currency}`}
            className="text-lg font-semibold tracking-tight text-ink"
          >
            {count(totals.projects, 'open project')}
            {overview.totals.length > 1 && ` in ${totals.currency}`}
          </h2>
          <FigureStats
            label={`Open projects in ${totals.currency}`}
            figures={totals}
            currency={totals.currency}
          />
        </section>
      ))}
      <Todo todo={overview.todo} />
      <Panel title="Projects">
        <PagedToolbar
          list={list}
          search="Project name or reference"
          filters={[
            {
              name: 'show',
              label: 'Show',
              options: projectShows.map((show) => ({
                value: show,
                label: projectShowLabels[show],
              })),
            },
            {
              name: 'stage',
              label: 'Stage',
              options: [
                { value: '', label: 'Any stage' },
                ...words.stages.map((word) => ({ value: word.key, label: word.label })),
              ],
            },
            {
              name: 'activity',
              label: 'Charitable activity',
              options: [
                { value: '', label: 'Any activity' },
                ...words.activities.map((word) => ({ value: word.key, label: word.label })),
              ],
            },
          ]}
          found={count(found.total, 'project')}
        />
        <DataTable
          caption="Projects by name, with what each has spent, agreed and left"
          captionHidden
          columns={projectColumns}
          rows={found.projects}
          rowKey={(project) => project.id}
          empty={<Nothing>No projects match.</Nothing>}
        />
        <Pager
          list={list}
          page={found.page}
          pageSize={found.pageSize}
          total={found.total}
          label="Pages of projects"
        />
      </Panel>
      <SpendingMonths
        months={overview.months}
        currency={overview.currency}
        of="every open project"
      />
      <Panel title="Coming up">
        <DataTable
          caption={`What is late, and what falls in the next ${count(overview.warnDays, 'day')}`}
          columns={comingColumns}
          rows={overview.coming}
          rowKey={(row) => `${row.kind}-${row.id}`}
          empty={
            <Nothing>
              Nothing is late, and nothing falls in the next {count(overview.warnDays, 'day')}.
            </Nothing>
          }
        />
      </Panel>
    </>
  );
}

/** The landing page: how the work stands, what needs someone, and every project. */
export default function ActivitiesPage() {
  const list = usePagedList();
  const { state, retry } = useLoad(loadLanding, list.key);
  const canManage = useCan('dca.projects.manage');
  return (
    <ActivitiesScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="The work your organisation does itself, beside its grants: projects, what they buy and what they cost. Your accounts package stays the book of record."
        actions={
          <>
            <LinkButton to={BUYING_PATH}>Buying</LinkButton>
            <LinkButton to={CONTRACTS_PATH}>Contracts</LinkButton>
            <LinkButton to={SUPPORT_PATH}>Help for grantees</LinkButton>
            <LinkButton to={REPORT_PATH}>Charitable activities</LinkButton>
            <LinkButton to={SETTINGS_PATH}>Settings</LinkButton>
            {canManage && (
              <LinkButton to={NEW_PROJECT_PATH} variant="primary">
                Add a project
              </LinkButton>
            )}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading activities" retry={retry}>
        {(loaded) => <Activities loaded={loaded} list={list} />}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
