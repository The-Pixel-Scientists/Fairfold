// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  CustomFieldsPanel,
  DataTable,
  EmptyState,
  Link,
  Meter,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  buttonClassName,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { RecordTasksPanel } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import {
  agreementStates,
  getSubmissionHistory,
  conditionStates,
  grantStatuses,
  paymentBases,
  variationStatuses,
} from '../../contracts/index.ts';
import { applicationTaskRoutes } from '../../contracts/index.ts';
import type { Payment, Report, Variation } from '../../contracts/index.ts';
import { formatDate, today as todayOnCalendar } from '../assessment/words.ts';
import { useParam } from '../programme/Page.tsx';
import { ConversationsPanel } from '../submissions/messages/ConversationsPanel.tsx';
import { loadSubmissionFields, saveSubmissionFields } from '../submissions/loaders.ts';
import { submissionPath } from '../submissions/paths.ts';
import { RisksPanel } from '../risks/RisksPanel.tsx';
import { GrantAuditsPanel } from '../audits/GrantAuditsPanel.tsx';
import { LinkedDocumentsPanel } from '../documents/LinkedDocumentsPanel.tsx';
import { EarlierPaymentsPanel } from '../history/EarlierPaymentsPanel.tsx';
import { FellowshipPanel } from '../fellowships/FellowshipPanel.tsx';
import { PartnersPanel } from '../partners/PartnersPanel.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import { pounds } from './drafts.ts';
import {
  budgetByCategory,
  daysBetween,
  loadGrant,
  nextPayment,
  paymentWords,
  reportWords,
  statusOf,
  statusTones,
  stepsFor,
} from './grants.ts';
import type { Grant, Step, StepPlace } from './grants.ts';
import { LifecyclePanel } from './LifecyclePanel.tsx';
import { VariationAsksPanel } from '../variation-requests/VariationAsksPanel.tsx';
import { useGrantExtensions } from '../extensions.tsx';
import { GRANTS_PATH } from './paths.ts';

const percent = (part: number, whole: number) =>
  whole <= 0 ? 0 : Math.round((part / whole) * 100);

/** Where on the submission page a step is done. */
const placePath = (submissionId: string, place: StepPlace) =>
  `${submissionPath(submissionId)}${place === 'decision' ? '' : `#${place}`}`;

function Steps({ grant, steps }: { grant: Grant; steps: readonly Step[] }) {
  if (steps.length === 0) {
    const next = nextPayment(grant.schedule);
    return (
      <Notice tone="success" title="Nothing needs doing on this grant">
        {grant.award.closeout !== null
          ? `It closed on ${formatDate(grant.award.closeout.closedAt.slice(0, 10))}.`
          : next === undefined
            ? 'No payment is waiting.'
            : `The next payment of ${pounds(next.amountMinor, grant.award.currency)} is due on ${formatDate(next.dueOn)}.`}
      </Notice>
    );
  }
  return (
    <section aria-labelledby="grant-steps" className="flex flex-col gap-3">
      <h2 id="grant-steps" className="text-lg font-semibold tracking-tight text-ink">
        What needs doing
      </h2>
      <ul className="flex flex-col gap-2">
        {steps.map((step, index) => (
          <li key={index}>
            <Notice
              tone={step.tone}
              title={step.title}
              action={<Link to={placePath(grant.submission.id, step.place)}>{step.action}</Link>}
            >
              {step.detail}
            </Notice>
          </li>
        ))}
      </ul>
    </section>
  );
}

const instalmentsLeft = (count: number) =>
  count === 1 ? '1 instalment left' : `${String(count)} instalments left`;

/** When the next payment is due, counted from today. */
function nextDue(dueOn: string, today: string): string {
  const until = daysBetween(today, dueOn);
  if (until < 0)
    return `Was due ${formatDate(dueOn)}, ${String(-until)} day${until === -1 ? '' : 's'} ago`;
  if (until === 0) return 'Due today';
  return `Due ${formatDate(dueOn)}`;
}

function Figures({ grant, today }: { grant: Grant; today: string }) {
  const { award, schedule, budget } = grant;
  const awardMinor = award.awardMinor ?? 0;
  const paidMinor = schedule.totals.paidMinor;
  const remainingMinor = award.closeout === null ? Math.max(0, awardMinor - paidMinor) : 0;
  const next = award.closeout === null ? nextPayment(schedule) : undefined;
  const reported = budget.lines.some((line) => line.actualMinor !== null);
  const committed =
    budget.totals.contractedMinor > 0 ? budget.totals.contractedMinor : budget.totals.plannedMinor;
  return (
    <div className="flex flex-col gap-4">
      <Stats
        label="Grant figures"
        items={[
          {
            label: 'Awarded',
            value: pounds(awardMinor, grant.award.currency),
            detail:
              award.decidedMinor !== null && award.decidedMinor !== awardMinor
                ? `Varied from ${pounds(award.decidedMinor, grant.award.currency)}`
                : 'As decided',
          },
          {
            label: 'Paid',
            value: pounds(paidMinor, grant.award.currency),
            detail:
              award.repaidMinor > 0
                ? `${String(percent(paidMinor, awardMinor))}% of the award; ${pounds(award.repaidMinor, grant.award.currency)} paid back`
                : `${String(percent(paidMinor, awardMinor))}% of the award`,
          },
          {
            label: 'Still to pay',
            value: pounds(remainingMinor, grant.award.currency),
            detail:
              award.closeout !== null
                ? `${pounds(award.closeout.releasedMinor, grant.award.currency)} released at closeout`
                : award.writtenBackMinor > 0
                  ? `${instalmentsLeft(schedule.payments.filter((p) => p.paidOn === null).length)}; ${pounds(award.writtenBackMinor, grant.award.currency)} written back`
                  : instalmentsLeft(schedule.payments.filter((p) => p.paidOn === null).length),
          },
          {
            label: 'Spent by the grantee',
            value: reported
              ? pounds(budget.totals.actualMinor, grant.award.currency)
              : 'Not reported',
            detail:
              committed > 0
                ? `Against a budget of ${pounds(committed, grant.award.currency)}`
                : 'No budget yet',
          },
          {
            label: 'Next payment',
            value: next === undefined ? 'None' : pounds(next.amountMinor, grant.award.currency),
            detail: next === undefined ? 'Nothing scheduled' : nextDue(next.dueOn, today),
          },
        ]}
      />
      {awardMinor > 0 && (
        <Meter
          label="Paid so far"
          value={paidMinor}
          max={awardMinor}
          valueText={`${pounds(paidMinor, grant.award.currency)} of ${pounds(awardMinor, grant.award.currency)}`}
          tone="success"
        />
      )}
    </div>
  );
}

/** The way to change what a panel shows, which is done on the application. It looks like every other panel's Change. */
const manage = (submissionId: string, place: StepPlace, what: string) => (
  <Link to={placePath(submissionId, place)} className={buttonClassName()}>
    Change<span className="sr-only"> {what}</span>
  </Link>
);

function PaymentsPanel({ grant, today }: { grant: Grant; today: string }) {
  const columns: readonly Column<Payment>[] = [
    {
      key: 'due',
      header: 'Due',
      rowHeader: true,
      // The basis sits under the date, so the table fits the panel's width.
      cell: (payment) => (
        <span className="block min-w-28 whitespace-normal">
          {formatDate(payment.dueOn)}
          <span className="block text-sm text-muted">
            {paymentBases[payment.basis]}
            {payment.condition !== '' && `: ${payment.condition}`}
          </span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (payment) => pounds(payment.amountMinor, grant.award.currency),
    },
    {
      key: 'state',
      header: 'State',
      cell: (payment) => {
        const { text, tone, on } = paymentWords(payment, today);
        return (
          <span className="block">
            <Tag tone={tone}>{text}</Tag>
            {on !== undefined && <span className="block text-sm text-muted">{on}</span>}
          </span>
        );
      },
    },
  ];
  return (
    <Panel title="Payments" actions={manage(grant.submission.id, 'finance', 'the payments')}>
      {grant.schedule.payments.length === 0 ? (
        <p className="text-body text-muted">No payments are scheduled yet.</p>
      ) : (
        <DataTable
          caption="Payment schedule"
          captionHidden
          columns={columns}
          rows={grant.schedule.payments}
          rowKey={(payment) => payment.id}
        />
      )}
    </Panel>
  );
}

function ReportsPanel({ grant, today }: { grant: Grant; today: string }) {
  const columns: readonly Column<Report>[] = [
    {
      key: 'title',
      header: 'Report',
      rowHeader: true,
      cell: (report) => <span className="block min-w-32 whitespace-normal">{report.title}</span>,
    },
    { key: 'due', header: 'Due', cell: (report) => formatDate(report.dueOn) },
    {
      key: 'state',
      header: 'State',
      cell: (report) => {
        const { text, tone } = reportWords(report, today);
        return <Tag tone={tone}>{text}</Tag>;
      },
    },
  ];
  return (
    <Panel
      title="Progress reports"
      actions={manage(grant.submission.id, 'reports', 'the progress reports')}
    >
      {grant.reports.length === 0 ? (
        <p className="text-body text-muted">No progress reports are scheduled yet.</p>
      ) : (
        <DataTable
          caption="Progress reports, one row for each report due"
          captionHidden
          columns={columns}
          rows={grant.reports}
          rowKey={(report) => report.id}
        />
      )}
    </Panel>
  );
}

function AgreementPanel({ grant }: { grant: Grant }) {
  const { agreement, conditions } = grant.award;
  return (
    <Panel
      title="Agreement and conditions"
      actions={manage(grant.submission.id, 'finance', 'the agreement and conditions')}
    >
      <SummaryList
        items={[
          {
            term: 'Agreement',
            value: agreement === null ? 'Not written yet' : agreementStates[agreement.state],
          },
          ...(agreement?.offeredAt
            ? [{ term: 'Offered', value: formatDate(agreement.offeredAt.slice(0, 10)) }]
            : []),
          ...(agreement?.acceptedAt
            ? [{ term: 'Accepted', value: formatDate(agreement.acceptedAt.slice(0, 10)) }]
            : []),
        ]}
      />
      {conditions.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Conditions">
          {conditions.map((condition) => (
            <li key={condition.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-body text-ink">{condition.title}</span>
              <Tag tone={condition.state === 'open' ? 'warning' : 'success'}>
                {conditionStates[condition.state]}
              </Tag>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function BudgetPanel({ grant }: { grant: Grant }) {
  const categories = budgetByCategory(grant.budget);
  return (
    <Panel
      title="Budget against spend"
      actions={manage(grant.submission.id, 'finance', 'the budget')}
    >
      {categories.length === 0 ? (
        <p className="text-body text-muted">There is no budget on this grant yet.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {categories.map((entry) => (
            <Meter
              key={entry.category}
              label={entry.category}
              value={entry.spentMinor}
              max={Math.max(entry.committedMinor, 1)}
              valueText={
                entry.reported
                  ? `${pounds(entry.spentMinor, grant.award.currency)} of ${pounds(entry.committedMinor, grant.award.currency)}`
                  : `Nothing reported of ${pounds(entry.committedMinor, grant.award.currency)}`
              }
              tone={entry.spentMinor > entry.committedMinor ? 'danger' : 'accent'}
            />
          ))}
          {grant.budget.totals.underspendMinor > 0 && (
            <p className="text-body text-muted">
              Underspend in periods that have ended:{' '}
              {pounds(grant.budget.totals.underspendMinor, grant.award.currency)}.
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}

function VariationsPanel({ grant }: { grant: Grant }) {
  const columns: readonly Column<Variation>[] = [
    {
      key: 'when',
      header: 'Asked',
      rowHeader: true,
      cell: (variation) => formatDate(variation.createdAt.slice(0, 10)),
    },
    {
      key: 'change',
      header: 'Award',
      cell: (variation) =>
        `${pounds(variation.awardBeforeMinor, grant.award.currency)} to ${pounds(variation.awardAfterMinor, grant.award.currency)}`,
    },
    {
      key: 'reason',
      header: 'Why',
      cell: (variation) => (
        <span className="block min-w-40 whitespace-normal">{variation.reason}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (variation) => variationStatuses[variation.status],
    },
  ];
  if (grant.award.variations.length === 0) return null;
  return (
    <Panel title="Variations" actions={manage(grant.submission.id, 'finance', 'the variations')}>
      <DataTable
        caption="Variations, one row for each variation"
        captionHidden
        columns={columns}
        rows={grant.award.variations}
        rowKey={(variation) => variation.id}
      />
    </Panel>
  );
}

function CloseoutPanel({ grant }: { grant: Grant }) {
  const { closeout } = grant.award;
  if (closeout === null) return null;
  return (
    <Panel title="Closeout">
      <SummaryList
        items={[
          { term: 'Closed', value: formatDate(closeout.closedAt.slice(0, 10)) },
          { term: 'Paid in all', value: pounds(closeout.paidMinor, grant.award.currency) },
          { term: 'Released', value: pounds(closeout.releasedMinor, grant.award.currency) },
          { term: 'Underspend', value: pounds(closeout.underspendMinor, grant.award.currency) },
          ...(closeout.note === '' ? [] : [{ term: 'Note', value: closeout.note }]),
        ]}
      />
    </Panel>
  );
}

/** Who changed the application and its grant, and when. */
function GrantHistory({ submissionId }: { submissionId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getSubmissionHistory, { params: { submissionId }, query }),
    [submissionId],
  );
  return <RecordHistory load={load} what="this grant" />;
}

/** The funder's own fields on this grant, changed by those who triage. */
function GrantFields({ submissionId }: { submissionId: string }) {
  const canEdit = useCan('grants.applications.triage');
  return (
    <CustomFieldsPanel
      id={submissionId}
      load={loadSubmissionFields}
      save={saveSubmissionFields}
      canEdit={canEdit}
    />
  );
}

function GrantView({ grant }: { grant: Grant }) {
  const today = todayOnCalendar();
  const extensions = useGrantExtensions();
  if (grant.award.awardMinor === null) {
    return (
      <EmptyState title="This submission has no award" headingLevel="h2">
        <p>
          A grant starts when a decision awards an amount.{' '}
          <Link to={submissionPath(grant.submission.id)}>Open the submission</Link>
        </p>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-8">
      <Figures grant={grant} today={today} />
      <Steps grant={grant} steps={stepsFor(grant, today)} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-6">
          {/* The wide column holds what needs width: the tables, the budget bars and the risk grid. */}
          <ConversationsPanel submissionId={grant.submission.id} />
          <PaymentsPanel grant={grant} today={today} />
          <EarlierPaymentsPanel submissionId={grant.submission.id} />
          <BudgetPanel grant={grant} />
          <ReportsPanel grant={grant} today={today} />
          {extensions.map(({ key, Panels }) => (
            <Panels key={key} submissionId={grant.submission.id} />
          ))}
          <VariationsPanel grant={grant} />
          <VariationAsksPanel
            submissionId={grant.submission.id}
            variations={grant.award.variations}
            currency={grant.award.currency}
          />
          <RisksPanel submissionId={grant.submission.id} />
        </div>
        <div className="flex flex-col gap-6">
          <LifecyclePanel submissionId={grant.submission.id} />
          <FellowshipPanel submissionId={grant.submission.id} />
          <GrantFields submissionId={grant.submission.id} />
          <RecordTasksPanel
            routes={applicationTaskRoutes}
            params={{ submissionId: grant.submission.id }}
            record="this grant"
          />
          <AgreementPanel grant={grant} />
          <PartnersPanel submissionId={grant.submission.id} />
          <GrantAuditsPanel submissionId={grant.submission.id} />
          <LinkedDocumentsPanel recordKey={`submission:${grant.submission.id}`} />
          <CloseoutPanel grant={grant} />
          <GrantHistory submissionId={grant.submission.id} />
        </div>
      </div>
    </div>
  );
}

function GrantDetail({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadGrant, submissionId);
  const loaded = state.status === 'ready' ? state.value : null;
  const name = loaded?.submission.organisation.name ?? 'Grant';
  useRecordTitle(loaded?.submission.organisation.name);
  const status = loaded === null ? null : statusOf(loaded);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Grants', to: GRANTS_PATH }, { label: name }]}
        title={name}
        eyebrow={
          loaded && (
            <>
              {status !== null && loaded.award.awardMinor !== null && (
                <Tag tone={statusTones[status]}>{grantStatuses[status]}</Tag>
              )}
              <span>
                {loaded.submission.programme.title}, {loaded.submission.round.title}
              </span>
            </>
          )
        }
        actions={
          <Link to={submissionPath(submissionId)} className={buttonClassName('secondary')}>
            Open the application
          </Link>
        }
      />
      <WhenLoaded state={state} label="Loading the grant" retry={retry}>
        {(grant) => <GrantView grant={grant} />}
      </WhenLoaded>
    </>
  );
}

/** One grant whole: its figures, what needs doing, and its payments, reports, agreement and budget. */
export default function GrantPage() {
  const submissionId = useParam('submissionId');
  return (
    <ReadPage title="Grant">
      <GrantDetail submissionId={submissionId} />
    </ReadPage>
  );
}
