// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DataTable,
  EmptyState,
  HorizontalBars,
  Link,
  LinkButton,
  Meter,
  None,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  RunningTotalChart,
  Stats,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, NoticeTone } from '@pixel-scientists/ui';

import { comingKindLabels, estateLabel } from '../contracts/index.ts';
import type { Coming, ComingKind, FundraisingOverview } from '../contracts/index.ts';
import { loadOverview } from './loaders.ts';
import { FundraisingScreen } from './parts.tsx';
import {
  askPath,
  ASKS_PATH,
  campaignPath,
  CAMPAIGNS_PATH,
  GIFT_AID_PATH,
  GIFTS_PATH,
  IMPORT_PATH,
  LEGACIES_PATH,
  legacyPath,
  LETTERS_PATH,
  NEW_ASK_PATH,
  NEW_CAMPAIGN_PATH,
  NEW_GIFT_PATH,
  promisePath,
  PROMISES_PATH,
  SETTINGS_PATH,
  SUPPORTERS_PATH,
  THANKS_PATH,
} from './paths.ts';
import { against, count, formatDate, money, monthName, percentOf } from './words.ts';

const TITLE = 'Fundraising';

interface Step {
  key: keyof FundraisingOverview['todo'];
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
    key: 'thanksLate',
    tone: 'danger',
    one: 'supporter has waited too long for a thank-you',
    other: 'supporters have waited too long for a thank-you',
    detail: 'Their oldest gift is past the days you set for saying thank you.',
    to: `${THANKS_PATH}?show=late`,
    link: 'Thank them',
  },
  {
    key: 'lettersFailed',
    tone: 'danger',
    one: 'thank-you email did not go',
    other: 'thank-you emails did not go',
    detail: 'Check the address, or print the letter instead.',
    to: `${LETTERS_PATH}?show=failed`,
    link: 'See which',
  },
  {
    key: 'asksLate',
    tone: 'warning',
    one: 'ask has something late',
    other: 'asks have something late',
    detail: 'A next step or a decision is past its day.',
    to: `${ASKS_PATH}?show=late`,
    link: 'Open the pipeline',
  },
  {
    key: 'missed',
    tone: 'warning',
    one: 'regular gift or pledge has a payment missing',
    other: 'regular gifts and pledges have a payment missing',
    detail: 'Record it if it came in, ask the donor, or stop waiting for it.',
    to: `${PROMISES_PATH}?show=missed`,
    link: 'See which',
  },
  {
    key: 'unconfirmed',
    tone: 'warning',
    one: 'gift waits on a spoken declaration',
    other: 'gifts wait on a spoken declaration',
    detail: 'Confirm it to the donor in writing before you claim Gift Aid.',
    to: `${GIFTS_PATH}?aid=unconfirmed`,
    link: 'See the gifts',
  },
  {
    key: 'legaciesLate',
    tone: 'warning',
    one: 'legacy was expected by now',
    other: 'legacies were expected by now',
    detail: 'Ask the executor how it stands, or give it a new day.',
    to: `${LEGACIES_PATH}?show=late`,
    link: 'See which',
  },
  {
    key: 'toThank',
    tone: 'info',
    one: 'supporter to thank',
    other: 'supporters to thank',
    detail: 'Email or print a letter for each, or note that you thanked them yourself.',
    to: THANKS_PATH,
    link: 'Say thank you',
  },
  {
    key: 'undeclared',
    tone: 'info',
    one: 'gift has no Gift Aid declaration',
    other: 'gifts have no Gift Aid declaration',
    detail: 'One declaration can cover everything a donor gave in the last four years.',
    to: `${GIFTS_PATH}?aid=undeclared`,
    link: 'See the gifts',
  },
  {
    key: 'unnamed',
    tone: 'info',
    one: 'imported gift has no donor',
    other: 'imported gifts have no donor',
    detail: 'Name the donor and it can be thanked for and claimed on.',
    to: `${GIFTS_PATH}?show=unnamed`,
    link: 'Name the donors',
  },
  {
    key: 'campaignsOver',
    tone: 'info',
    one: 'campaign is past its last day',
    other: 'campaigns are past their last day',
    detail: 'Close it, and write down what you learned while you remember.',
    to: `${CAMPAIGNS_PATH}?show=over`,
    link: 'See which',
  },
];

function Todo({ todo }: { todo: FundraisingOverview['todo'] }) {
  const open = steps.filter((step) => todo[step.key] > 0);
  if (open.length === 0) return null;
  return (
    <section aria-labelledby="fundraising-steps" className="flex flex-col gap-3">
      <h2 id="fundraising-steps" className="text-lg font-semibold tracking-tight text-ink">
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

type Month = FundraisingOverview['months'][number];

/** The last day of a month, `2027-02` as `2027-02-28`. */
const monthEnd = (month: string): string => {
  const [year = 0, at = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, at, 0)).toISOString().slice(0, 10);
};

/** What has come in so far this year, drawn over the whole of last year. */
function Raised({ overview, today }: { overview: FundraisingOverview; today: string }) {
  const { currency, months, raisedMinor, lastYearToDateMinor } = overview;
  if (months.every((month) => month.amountMinor === 0 && month.yearBeforeMinor === 0)) return null;
  let [soFar, before] = [0, 0];
  const points: { date: string; value: number }[] = [];
  const plan: { date: string; value: number }[] = [];
  for (const { month, amountMinor, yearBeforeMinor } of months) {
    const last = monthEnd(month);
    before += yearBeforeMinor;
    plan.push({ date: last, value: before });
    if (`${month}-01` > today) continue;
    soFar += amountMinor;
    points.push({ date: last > today ? today : last, value: soFar });
  }
  const columns: readonly Column<Month>[] = [
    { key: 'month', header: 'Month', rowHeader: true, cell: ({ month }) => monthName(month) },
    {
      key: 'now',
      header: 'This year',
      align: 'end',
      cell: ({ month, amountMinor }) =>
        `${month}-01` > today ? <None words="Not here yet" /> : money(amountMinor, currency),
    },
    {
      key: 'before',
      header: 'The year before',
      align: 'end',
      cell: ({ yearBeforeMinor }) => money(yearBeforeMinor, currency),
    },
  ];
  const beside = against(raisedMinor, lastYearToDateMinor);
  return (
    <ChartPanel
      title="Raised this year"
      takeaway={`${money(raisedMinor, currency)} since ${formatDate(overview.year.startsOn)}. ${beside ?? 'Nothing was recorded by this day last year'}.`}
      footnote={`Gifts in ${currency}, by the day they came in. The dashed line is the whole of last year, month by month.`}
      numbers={
        <DataTable
          caption="What came in each month, this year and the year before"
          captionHidden
          columns={columns}
          rows={months}
          rowKey={({ month }) => month}
        />
      }
    >
      <RunningTotalChart
        title="Raised so far"
        points={points}
        pointsLabel="This year"
        plan={plan}
        planLabel="The year before"
        format={(minor) => money(minor, currency)}
        formatDate={formatDate}
      />
    </ChartPanel>
  );
}

/** How this year's money was paid. */
function Methods({ overview: { methods, currency } }: { overview: FundraisingOverview }) {
  const [most] = methods;
  if (most === undefined) return null;
  const total = methods.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  return (
    <ChartPanel
      title="How it was paid"
      takeaway={`${most.method.label} brought in ${percentOf(most.amountMinor, total) ?? '0%'} of this year’s money.`}
      numbers={
        <DataTable
          caption="How this year’s gifts were paid"
          captionHidden
          columns={[
            { key: 'method', header: 'Paid by', rowHeader: true, cell: (row) => row.method.label },
            {
              key: 'amount',
              header: 'Came in',
              align: 'end',
              cell: (row) => money(row.amountMinor, currency),
            },
            {
              key: 'gifts',
              header: 'Gifts',
              align: 'end',
              cell: (row) => row.gifts.toLocaleString('en-GB'),
            },
          ]}
          rows={methods}
          rowKey={(row) => row.method.key}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Came in', fill: 'fill-success' }]}
        max={most.amountMinor}
        rows={methods.map((row) => ({
          key: row.method.key,
          label: row.method.label,
          values: [{ value: row.amountMinor, text: money(row.amountMinor, currency) }],
        }))}
      />
    </ChartPanel>
  );
}

const recordPaths: Record<ComingKind, (id: string) => string> = {
  next_step: askPath,
  decision: askPath,
  pledge: promisePath,
  legacy: legacyPath,
  campaign_end: campaignPath,
};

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
        <Link to={recordPaths[row.kind](row.recordId)}>{estateLabel(row.title)}</Link>
        {row.about !== '' && (
          <span className="block text-sm font-normal text-muted">{row.about}</span>
        )}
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

function Campaigns({ overview: { campaigns } }: { overview: FundraisingOverview }) {
  const canPlan = useCan('fundraising.campaigns.manage');
  return (
    <Panel title="Campaigns" actions={<LinkButton to={CAMPAIGNS_PATH}>Every campaign</LinkButton>}>
      {campaigns.length === 0 ? (
        <Nothing>
          No campaigns are open.
          {canPlan && (
            <>
              {' '}
              <Link to={NEW_CAMPAIGN_PATH}>Add one</Link> to see what an appeal or an event brings
              in.
            </>
          )}
        </Nothing>
      ) : (
        <ul className="grid gap-5 md:grid-cols-2">
          {campaigns.map((campaign) => (
            <li key={campaign.id} className="flex min-w-0 flex-col gap-1">
              <Link to={campaignPath(campaign.id)} className="font-semibold">
                {campaign.name}
              </Link>
              {campaign.targetMinor === null ? (
                <p className="text-body text-ink">
                  {money(campaign.raisedMinor, campaign.currency)} raised, with no target set
                </p>
              ) : (
                <Meter
                  label="Raised"
                  value={Math.min(campaign.raisedMinor, campaign.targetMinor)}
                  max={campaign.targetMinor}
                  valueText={`${money(campaign.raisedMinor, campaign.currency)} of ${money(campaign.targetMinor, campaign.currency)}`}
                  tone={campaign.raisedMinor >= campaign.targetMinor ? 'success' : 'accent'}
                />
              )}
              <p className="text-sm text-muted">
                {count(campaign.gifts, 'gift')} from {count(campaign.donors, 'donor')}
                {campaign.endsOn !== null &&
                  `, ${campaign.over ? 'ended' : 'ends'} ${formatDate(campaign.endsOn)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function GettingStarted() {
  const canGive = useCan('fundraising.gifts.manage');
  const canPlan = useCan('fundraising.campaigns.manage');
  return (
    <EmptyState
      title="Start with the gifts you already have"
      headingLevel="h2"
      action={
        canGive ? (
          <span className="flex flex-wrap justify-center gap-2">
            <LinkButton to={IMPORT_PATH} variant="primary">
              Import gifts from a file
            </LinkButton>
            <LinkButton to={NEW_GIFT_PATH}>Record one gift</LinkButton>
            {canPlan && <LinkButton to={NEW_ASK_PATH}>Add an ask</LinkButton>}
          </span>
        ) : undefined
      }
    >
      <p>
        Everyone who gives is on your shared record already, or joins it as you go. This page then
        shows what has come in, who to thank, what you are asking for and what Gift Aid you can
        claim.
      </p>
      {!canGive && <p>Someone who records gifts at your organisation can do this.</p>}
    </EmptyState>
  );
}

function Overview({ overview }: { overview: FundraisingOverview }) {
  const { currency, regular, pipeline, legacies, giftAid } = overview;
  const started =
    overview.months.some((month) => month.amountMinor > 0 || month.yearBeforeMinor > 0) ||
    overview.campaigns.length > 0 ||
    pipeline.asks > 0 ||
    legacies.open > 0 ||
    regular.givers > 0;
  if (!started) return <GettingStarted />;
  return (
    <>
      <Stats
        label="Fundraising this year"
        items={[
          {
            label: 'Raised this year',
            value: money(overview.raisedMinor, currency),
            detail: against(overview.raisedMinor, overview.lastYearToDateMinor),
          },
          {
            label: 'Donors this year',
            value: overview.donors.toLocaleString('en-GB'),
            detail: (
              <Link to={`${SUPPORTERS_PATH}?show=new`}>
                {overview.newDonors.toLocaleString('en-GB')} gave for the first time
              </Link>
            ),
          },
          {
            label: 'Regular gifts, a year',
            value: money(regular.yearlyMinor, currency),
            detail: (
              <Link to={`${PROMISES_PATH}?kind=regular`}>
                {count(regular.givers, 'regular giver')}
              </Link>
            ),
          },
          {
            label: 'Asked for',
            value: money(pipeline.amountMinor, currency),
            detail: (
              <>
                <Link to={ASKS_PATH}>{count(pipeline.asks, 'open ask')}</Link>,{' '}
                {money(pipeline.likelyMinor, currency)} likely
              </>
            ),
          },
          {
            label: 'Legacies to come',
            value: money(legacies.toComeMinor, currency),
            detail: (
              <Link to={LEGACIES_PATH}>{count(legacies.open, 'open legacy', 'open legacies')}</Link>
            ),
          },
          {
            label: 'Gift Aid to claim',
            value: money(giftAid.readyTaxMinor, 'GBP'),
            detail: (
              <Link to={GIFT_AID_PATH}>on {count(giftAid.readyGifts, 'gift')} that are ready</Link>
            ),
          },
        ]}
      />
      <Todo todo={overview.todo} />
      <Raised overview={overview} today={overview.today} />
      <Campaigns overview={overview} />
      <Panel title="Coming up">
        <DataTable
          caption={`What is late, and what falls in the next ${count(overview.warnDays, 'day')}`}
          columns={comingColumns}
          rows={overview.coming}
          rowKey={(row) => `${row.kind}-${row.recordId}`}
          empty={
            <Nothing>
              Nothing is late, and nothing falls in the next {count(overview.warnDays, 'day')}.
            </Nothing>
          }
        />
      </Panel>
      <Methods overview={overview} />
    </>
  );
}

/** The landing page: what came in, what needs someone, and what is on its way. */
export default function FundraisingPage() {
  const { state, retry } = useLoad(loadOverview);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE} section>
      <PageHeader
        title={TITLE}
        description="Who gives to you, what they gave and promised, and what you are asking for. Your accounts package stays the book of record."
        actions={
          <>
            <LinkButton to={SETTINGS_PATH}>Settings</LinkButton>
            {canGive && (
              <>
                <LinkButton to={IMPORT_PATH}>Import gifts</LinkButton>
                <LinkButton to={NEW_GIFT_PATH} variant="primary">
                  Record a gift
                </LinkButton>
              </>
            )}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading fundraising" retry={retry}>
        {(overview) => <Overview overview={overview} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
