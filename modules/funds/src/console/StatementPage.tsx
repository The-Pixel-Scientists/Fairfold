// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A donor's statement (ADR 0133): what was in their fund, what came in and
// went out, what it awarded and what is left, between two days. The sheet is
// made to be given to the donor, so everything meant for staff is left off
// the paper. It is worked out when it is opened and kept nowhere.

import {
  Button,
  cx,
  DataTable,
  DateField,
  ErrorSummary,
  Link,
  Notice,
  PageHeader,
  Panel,
  refuse,
  saveText,
  SummaryList,
  useLoad,
  useNavigate,
  usePaperColours,
  useSearch,
  useSession,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, SearchSchema } from '@pixel-scientists/ui';
import { ProblemError } from '@pixel-scientists/domain/api';
import {
  addDays,
  addMonths,
  csvText,
  currencyOf,
  plainMoney,
  todayIn,
} from '@pixel-scientists/domain/platform';
import type { CsvCell } from '@pixel-scientists/domain/platform';
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { fundsMessages, statementLineLabels, statementQuerySchema } from '../contracts/index.ts';
import type { Fund, Period, Statement, StatementQuery } from '../contracts/index.ts';
import { loadFigures, loadOneFund, loadPeriods, loadStatement } from './loaders.ts';
import { FundsScreen, LinkButton, None, useParam } from './parts.tsx';
import { fundPath, FUNDS_PATH, statementPath } from './paths.ts';
import { daysWords, differenceWords, formatDate, money } from './words.ts';

const TITLE = "Donor's statement";

type Days = StatementQuery;

/**
 * The days to start with: the last finished period the fund's balances reach
 * back to, or the last finished quarter, or every day since its first
 * balance. Null with no balance to start from yet.
 */
export function firstDays(
  earliest: string | null,
  periods: readonly Pick<Period, 'startsOn' | 'endsOn'>[],
  today: string,
): Days | null {
  if (earliest === null || earliest >= today) return null;
  const start = addDays(earliest, 1);
  const period = periods
    .filter(({ startsOn, endsOn }) => startsOn >= start && endsOn < today)
    .toSorted((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
  if (period !== undefined) return { from: period.startsOn, to: period.endsOn };
  const month = Number(today.slice(5, 7));
  const quarter = addMonths(`${today.slice(0, 7)}-01`, -((month - 1) % 3));
  const from = addMonths(quarter, -3);
  return from >= start ? { from, to: addDays(quarter, -1) } : { from: start, to: today };
}

/** What the page reads, by `fundId/from/to/today`. The two days are empty until the address has them. */
async function load(key: string) {
  const [fundId = '', from = '', to = '', today = ''] = key.split('/');
  const [fund, { figures }, { periods }] = await Promise.all([
    loadOneFund(fundId),
    loadFigures(fundId),
    loadPeriods(),
  ]);
  const days =
    from === ''
      ? firstDays(figures.map(({ asAt }) => asAt).toSorted()[0] ?? null, periods, today)
      : { from, to };
  if (days === null) return { fund, days, statement: null, problem: '' };
  try {
    const statement = await loadStatement(`${fundId}/${days.from}/${days.to}`);
    return { fund, days, statement, problem: '' };
  } catch (error) {
    // The days cannot be covered. Say why, beside the way to choose others.
    if (!(error instanceof ProblemError) || (error.status !== 409 && error.status !== 400)) {
      throw error;
    }
    return { fund, days, statement: null, problem: error.errors[0]?.message ?? error.detail };
  }
}

/** The two days in the address, or none where they are left out or edited into something else. */
const daysInAddress: SearchSchema<Days | null> = {
  safeParse: (input) => {
    const parsed = statementQuerySchema.safeParse(input);
    return { success: true, data: parsed.success ? parsed.data : null };
  },
};

function ChooseDays({ fundId, days, today }: { fundId: string; days: Days | null; today: string }) {
  const navigate = useNavigate();
  const [shown, setShown] = useState(days);
  const [from, setFrom] = useState<string | null>(days?.from ?? null);
  const [to, setTo] = useState<string | null>(days?.to ?? null);
  // Going back in the browser shows other days, so the boxes follow them.
  if (days?.from !== shown?.from || days?.to !== shown?.to) {
    setShown(days);
    setFrom(days?.from ?? null);
    setTo(days?.to ?? null);
  }
  const form = useSubmit(['from', 'to'], () => {
    if (from === null) refuse('from', 'Enter the first day.');
    if (to === null || to < from) refuse('to', fundsMessages.statementTo);
    if (to > today) refuse('to', fundsMessages.statementPast);
    navigate(`${statementPath(fundId)}?from=${from}&to=${to}`);
    return Promise.resolve();
  });
  return (
    <Panel title="Days it covers" className="print:hidden">
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <DateField form={form} id="from" label="First day" value={from} onChange={setFrom} />
          <DateField form={form} id="to" label="Last day" value={to} onChange={setTo} />
        </div>
        <div>
          <Button type="submit">Show these days</Button>
        </div>
      </form>
    </Panel>
  );
}

/** An amount with a minus sign where money went out. Not every screen reader reads the sign, so it hears the word. */
export function Signed({ minor, currency }: { minor: number; currency: string }) {
  if (minor >= 0) return <>{money(minor, currency)}</>;
  const sum = money(-minor, currency);
  return (
    <>
      <span aria-hidden="true">−{sum}</span>
      <span className="sr-only">minus {sum}</span>
    </>
  );
}

/** One row of the first table: what was in the fund, or what a kind of money did to it. */
interface Row {
  readonly key: string;
  readonly label: string;
  readonly totalMinor: number;
  readonly capitalMinor: number | null;
  /** What was in the fund on a day, and not a change to it. */
  readonly standing: boolean;
}

/** What was in it at the start, each line, and what was in it at the end. The paper and the file both read these. */
export const rowsOf = ({ from, to, opening, lines, closing }: Statement): Row[] => [
  {
    key: 'opening',
    label: `In the fund at the start of ${formatDate(from)}`,
    ...opening,
    standing: true,
  },
  ...lines.map((line) => ({
    key: line.kind,
    label: statementLineLabels[line.kind],
    totalMinor: line.totalMinor,
    capitalMinor: line.capitalMinor,
    standing: false,
  })),
  {
    key: 'closing',
    label: `In the fund at the end of ${formatDate(to)}`,
    ...closing,
    standing: true,
  },
];

/** Whether the capital is told apart from what may be spent. */
const tellsCapital = ({ opening, closing }: Statement) =>
  opening.capitalMinor !== null && closing.capitalMinor !== null;

/** Who an award went to. A person is never named to a donor. */
const awardedTo = ({ name }: Statement['awards'][number]) => name ?? 'A person';

/**
 * The statement as a file for a spreadsheet: the lines and sums the paper
 * has. A fund's and an applicant's own words are written as the shared CSV
 * writer does, so a spreadsheet runs none of them.
 */
export function statementCsv(statement: Statement): string {
  const { fund, from, to, promisedMinor, freeMinor } = statement;
  const currency = currencyOf(statement.currency);
  const plain = (amountMinor: number) => plainMoney({ amountMinor, currency });
  const line = (cells: {
    readonly part: string;
    readonly what: string;
    readonly programme?: string | null;
    readonly day?: string | null;
    readonly from?: string | null;
    readonly to?: string | null;
    readonly amount?: string;
    readonly capital?: string;
    readonly toSpend?: string;
    readonly paid?: string;
    readonly toPay?: string;
  }): CsvCell[] => [
    cells.part,
    cells.what,
    cells.programme,
    cells.day,
    cells.from,
    cells.to,
    cells.amount,
    cells.capital,
    cells.toSpend,
    cells.paid,
    cells.toPay,
    cells.amount === undefined ? '' : currency,
  ];
  const unknown = fund.keepsCapital ? 'Not known' : '';
  return csvText(
    [
      'Part',
      'What',
      'Programme',
      'Day',
      'First day',
      'Last day',
      'Amount',
      'Capital',
      'To spend',
      'Paid in these days',
      'Still to pay',
      'Currency',
    ],
    [
      line({ part: 'Statement', what: fund.name, from, to }),
      ...rowsOf(statement).map(({ label, totalMinor, capitalMinor }) =>
        line({
          part: 'Fund',
          what: label,
          amount: plain(totalMinor),
          capital: capitalMinor === null ? unknown : plain(capitalMinor),
          toSpend: capitalMinor === null ? unknown : plain(totalMinor - capitalMinor),
        }),
      ),
      ...statement.differences.map(({ on, totalMinor }) =>
        line({
          part: 'Differences in the accounts',
          what: differenceWords(totalMinor, currency),
          day: on,
          amount: plain(totalMinor),
        }),
      ),
      ...statement.charges.map((charge) =>
        line({
          part: 'Charges',
          what: charge.name,
          day: charge.on,
          from: charge.from,
          to: charge.to,
          amount: plain(charge.amountMinor),
        }),
      ),
      ...statement.awards.map((award) =>
        line({
          part: 'Awards',
          what: awardedTo(award),
          programme: award.programme,
          day: award.awardedOn,
          amount: plain(award.awardMinor),
          paid: plain(award.paidMinor),
          toPay: plain(award.toPayMinor),
        }),
      ),
      line({
        part: 'Left',
        what: 'Promised and not yet paid',
        day: to,
        amount: plain(promisedMinor),
      }),
      line({
        part: 'Left',
        what: 'Left to spend once that is paid',
        day: to,
        amount: freeMinor === null ? 'Not known' : plain(freeMinor),
      }),
    ],
  );
}

const lineColumns = (statement: Statement): readonly Column<Row>[] => {
  const { currency } = statement;
  const shown = (row: Row, minor: number) => (
    <span className={row.standing ? 'font-semibold' : undefined}>
      <Signed minor={minor} currency={currency} />
    </span>
  );
  return [
    {
      key: 'what',
      header: 'What',
      rowHeader: true,
      cell: (row) => (
        <span
          className={cx(
            'block min-w-40 whitespace-normal wrap-anywhere',
            row.standing ? 'font-semibold' : 'font-normal',
          )}
        >
          {row.label}
        </span>
      ),
    },
    ...(tellsCapital(statement)
      ? [
          {
            key: 'capital',
            header: 'Capital',
            align: 'end' as const,
            cell: (row: Row) => shown(row, row.capitalMinor ?? 0),
          },
          {
            key: 'toSpend',
            header: 'To spend',
            align: 'end' as const,
            cell: (row: Row) => shown(row, row.totalMinor - (row.capitalMinor ?? 0)),
          },
        ]
      : []),
    { key: 'total', header: 'Total', align: 'end', cell: (row) => shown(row, row.totalMinor) },
  ];
};

type Charge = Statement['charges'][number];

const chargeColumns = (currency: string): readonly Column<Charge>[] => [
  { key: 'on', header: 'Taken on', cell: ({ on }) => formatDate(on) },
  {
    key: 'name',
    header: 'Charge',
    rowHeader: true,
    cell: ({ name }) => (
      <span className="block min-w-32 whitespace-normal wrap-anywhere">{name}</span>
    ),
  },
  {
    key: 'days',
    header: 'For the days',
    cell: ({ from, to }) =>
      from === null || to === null ? (
        <None words="No days given" />
      ) : (
        <span className="block min-w-32 whitespace-normal wrap-anywhere">
          {daysWords({ from, to })}
        </span>
      ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: ({ amountMinor }) => money(amountMinor, currency),
  },
];

type Award = Statement['awards'][number];

const awardColumns = (currency: string): readonly Column<Award>[] => [
  {
    key: 'who',
    header: 'Awarded to',
    rowHeader: true,
    cell: (award) => (
      <span className="block min-w-36 whitespace-normal wrap-anywhere">
        {awardedTo(award)}
        {award.programme !== null && (
          <span className="block text-sm font-normal text-muted">{award.programme}</span>
        )}
      </span>
    ),
  },
  {
    key: 'on',
    header: 'Awarded on',
    cell: ({ awardedOn }) =>
      awardedOn === null ? <None words="No day recorded" /> : formatDate(awardedOn),
  },
  {
    key: 'award',
    header: 'From this fund',
    align: 'end',
    cell: ({ awardMinor }) => money(awardMinor, currency),
  },
  {
    key: 'paid',
    header: 'Paid in these days',
    align: 'end',
    // Below zero where more came back than was paid.
    cell: ({ paidMinor }) =>
      paidMinor < 0 ? `${money(-paidMinor, currency)} paid back` : money(paidMinor, currency),
  },
  {
    key: 'toPay',
    header: 'Still to pay',
    align: 'end',
    cell: ({ toPayMinor }) => money(toPayMinor, currency),
  },
];

function SheetPart({
  title,
  together = false,
  children,
}: {
  title: string;
  /** Short enough to keep on one sheet of paper. A long table runs over. */
  together?: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cx('flex flex-col gap-2', together && 'break-inside-avoid')}
    >
      <h3 id={headingId} className="text-lg font-semibold tracking-tight text-ink">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The statement as it prints, with nothing on it meant for staff. */
function Sheet({ statement, organisation }: { statement: Statement; organisation: string | null }) {
  const { fund, currency, to, differences, charges, awards, promisedMinor, freeMinor } = statement;
  const days = daysWords(statement);
  return (
    <article
      aria-labelledby="statement"
      className="flex flex-col gap-6 border-t border-divider pt-6 text-body text-ink print:border-t-0 print:pt-0"
    >
      <header className="flex flex-col gap-1">
        {organisation !== null && <p className="font-semibold">{organisation}</p>}
        <h2 id="statement" className="text-xl font-semibold wrap-anywhere">
          {fund.name}
        </h2>
        <p className="text-muted">
          Statement{fund.donor !== null && ` for ${fund.donor}`}, {days}
        </p>
      </header>
      {fund.restriction !== '' && (
        <SheetPart title="What the donor asked for">
          <p className="max-w-prose whitespace-pre-line wrap-anywhere">{fund.restriction}</p>
        </SheetPart>
      )}
      <SheetPart title="What was in the fund">
        <DataTable
          caption={`What was in the fund, and what changed it, ${days}`}
          captionHidden
          columns={lineColumns(statement)}
          rows={rowsOf(statement)}
          rowKey={({ key }) => key}
        />
        {differences.length > 0 && (
          <div className="flex flex-col gap-1">
            <p>
              On these days the accounts showed a different sum from the one Fairfold had worked
              out. The table counts what the accounts showed.
            </p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {differences.map(({ on, totalMinor }) => (
                <li key={on}>
                  {formatDate(on)}: {differenceWords(totalMinor, currency)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </SheetPart>
      {charges.length > 0 && (
        <SheetPart title="Charges for looking after the fund">
          <DataTable
            caption={`Charges taken, ${days}`}
            captionHidden
            columns={chargeColumns(currency)}
            rows={charges.map((charge, index) => ({ ...charge, index }))}
            rowKey={({ index }) => String(index)}
          />
        </SheetPart>
      )}
      <SheetPart title="Awards from the fund">
        <DataTable
          caption={`Awards from the fund, ${days}`}
          captionHidden
          columns={awardColumns(currency)}
          rows={awards}
          rowKey={({ id }) => id}
          empty={<p>Nothing was awarded or paid from the fund in these days.</p>}
        />
      </SheetPart>
      <SheetPart title={`What was left at the end of ${formatDate(to)}`} together>
        <SummaryList
          items={[
            { term: 'Promised and not yet paid', value: money(promisedMinor, currency) },
            {
              term: 'Left to spend once that is paid',
              value:
                freeMinor === null ? 'Not known' : <Signed minor={freeMinor} currency={currency} />,
            },
          ]}
        />
      </SheetPart>
      <p className="text-sm text-muted">
        These figures come from Fairfold. They start from what{' '}
        {organisation === null ? "the organisation's" : `${organisation}'s`} accounts said was in
        the fund. The accounts are the official record.
      </p>
    </article>
  );
}

/** What stops a statement, and where to put it right. */
function CannotStart({ fund, problem }: { fund: Fund; problem: string }) {
  return (
    <Notice
      tone="info"
      title={
        problem === ''
          ? 'There is no balance to start from'
          : 'There is no statement for these days'
      }
    >
      {problem === ''
        ? 'A statement starts from what your accounts say is in the fund. Add a balance from before the first day you want it to cover.'
        : problem}{' '}
      <Link to={fundPath(fund.id)}>Go to the fund's balances</Link>
    </Notice>
  );
}

function StatementFor({
  loaded: { fund, days, statement, problem },
  today,
}: {
  loaded: Awaited<ReturnType<typeof load>>;
  today: string;
}) {
  usePaperColours();
  const { state } = useSession();
  const organisation =
    state.status === 'ready' ? (state.session.activeMembership?.tenant.name ?? null) : null;
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={TITLE}
          description="What was in the fund, what came in and went out, and what is left. Check it, then print it or save it as a PDF from the print window. It names no other giver, and nobody who was given a grant as a person."
          breadcrumbs={[
            { label: 'Fund Accounting', to: FUNDS_PATH },
            { label: fund.name, to: fundPath(fund.id) },
            { label: 'Statement' },
          ]}
          actions={
            statement === null ? (
              <LinkButton to={fundPath(fund.id)}>Back to the fund</LinkButton>
            ) : (
              <>
                <Button
                  variant="primary"
                  onClick={() => {
                    window.print();
                  }}
                >
                  Print or save as PDF
                </Button>
                <Button
                  onClick={() => {
                    saveText(
                      `fund-statement-${statement.from}-to-${statement.to}.csv`,
                      statementCsv(statement),
                      'text/csv;charset=utf-8',
                    );
                  }}
                >
                  Download CSV
                </Button>
              </>
            )
          }
        />
      </div>
      <ChooseDays fundId={fund.id} days={days} today={today} />
      <p role="status" className="sr-only">
        {statement === null ? '' : `Showing the statement for ${daysWords(statement)}.`}
      </p>
      {statement === null ? (
        <CannotStart fund={fund} problem={problem} />
      ) : (
        <>
          {statement.fund.keepsCapital && !tellsCapital(statement) && (
            <Notice
              tone="warning"
              title="How much of this fund is capital is not known"
              className="print:hidden"
            >
              The statement shows the fund as a whole, and what is left to spend as not known. To
              show them apart, <Link to={fundPath(fund.id)}>say how much is capital</Link> on each
              balance it uses.
            </Notice>
          )}
          <Sheet statement={statement} organisation={organisation} />
        </>
      )}
    </>
  );
}

/** A statement of one fund, to give to its donor. */
export default function StatementPage() {
  const fundId = useParam('fundId');
  const today = todayIn(useTenantTimeZone());
  const asked = useSearch(daysInAddress);
  const days = asked.success ? asked.data : null;
  const { state, retry } = useLoad(
    load,
    `${fundId}/${days?.from ?? ''}/${days?.to ?? ''}/${today}`,
  );
  return (
    <FundsScreen title={TITLE}>
      <WhenLoaded state={state} label="Loading this statement" retry={retry}>
        {(loaded) => <StatementFor loaded={loaded} today={today} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
