// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  useCan,
  useLoad,
  useSort,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import { programmeStatuses } from '../../contracts/index.ts';
import type {
  ProgrammeFigures,
  ProgrammeImport,
  ProgrammeList,
  Round,
} from '../../contracts/index.ts';
import { useState } from 'react';

import { formatLocalDay } from './format.ts';
import { loadProgrammeFigures, loadProgrammes } from './loaders.ts';
import { LinkButton, ManagePage, None, StatusTag } from './Page.tsx';
import { DECISION_REASONS_PATH } from '../decisions/paths.ts';
import { REFERENCE_QUESTIONS_PATH } from '../references/paths.ts';
import { AGREEMENT_SIGNING_PATH } from '../agreements/paths.ts';
import { CHANGE_KINDS_PATH } from '../variation-requests/paths.ts';
import { NEW_PROGRAMME_PATH, programmePath, roundPath } from './paths.ts';
import { FileProblem, ImportProgramme, LeftOut } from './ProgrammeFile.tsx';

type Row = ProgrammeList['programmes'][number] & {
  /** What the programme has done, when the member may read grants and it has made one (#277). */
  figures?: ProgrammeFigures['programmes'][number];
};

/** The round that opened last, which is the one a programme is running now. */
function latestRound(row: Row): Round | undefined {
  return row.rounds.reduce<Round | undefined>(
    (latest, round) => (latest === undefined || round.opensAt > latest.opensAt ? round : latest),
    undefined,
  );
}

const liveWords = (live: number) =>
  live === 0 ? 'None live' : `${String(live)} live ${live === 1 ? 'grant' : 'grants'}`;

/** What a programme has awarded and paid, in the funder's base currency. */
// These two are for every round the programme has run, and the budget beside them is one
// round's. The headers say which, so that nobody reads a round as spent fifteen times over.
const figureColumns = (currency: ProgrammeFigures['currency']): readonly Column<Row>[] => [
  {
    key: 'awarded',
    header: 'Awarded, all rounds',
    align: 'end',
    sortable: true,
    cell: (row) =>
      row.figures === undefined ? (
        <None />
      ) : (
        <span className="block whitespace-nowrap">
          {formatMoney({ amountMinor: row.figures.awardedMinor, currency })}
          <span className="block text-sm text-muted">{liveWords(row.figures.live)}</span>
        </span>
      ),
  },
  {
    key: 'paid',
    header: 'Paid, all rounds',
    align: 'end',
    sortable: true,
    cell: (row) =>
      row.figures === undefined ? (
        <None />
      ) : (
        formatMoney({ amountMinor: row.figures.paidMinor, currency })
      ),
  },
];

const columns: readonly Column<Row>[] = [
  {
    key: 'programme',
    header: 'Programme',
    sortable: true,
    rowHeader: true,
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
        <Link to={programmePath(row.id)}>{row.title}</Link>
        <span className="text-sm font-normal text-muted">{row.summary}</span>
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    cell: (row) => <StatusTag status={row.status} />,
  },
  {
    key: 'round',
    header: 'Latest round',
    cell: (row) => {
      const round = latestRound(row);
      return round === undefined ? (
        'No rounds yet'
      ) : (
        <Link to={roundPath(round.id)}>
          {round.title} <span className="sr-only">of {row.title}</span>
        </Link>
      );
    },
  },
  {
    key: 'closes',
    header: 'Closes',
    sortable: true,
    cell: (row) => {
      const round = latestRound(row);
      return round === undefined ? <None /> : formatLocalDay(round.closesAt);
    },
  },
  {
    key: 'budget',
    header: 'Latest round’s budget',
    align: 'end',
    sortable: true,
    cell: (row) => {
      const round = latestRound(row);
      return round === undefined ? <None /> : formatMoney(round.budget);
    },
  },
];

const sortKeys = {
  programme: (row: Row) => row.title,
  status: (row: Row) => programmeStatuses[row.status],
  closes: (row: Row) => latestRound(row)?.closesAt ?? '',
  budget: (row: Row) => latestRound(row)?.budget.amountMinor ?? 0,
  awarded: (row: Row) => row.figures?.awardedMinor ?? -1,
  paid: (row: Row) => row.figures?.paidMinor ?? -1,
};

function ProgrammeTable({
  programmes,
  figures,
}: {
  programmes: ProgrammeList['programmes'];
  figures: ProgrammeFigures | null;
}) {
  const byId = new Map(figures?.programmes.map((row) => [row.id, row]));
  const rows: Row[] = programmes.map((programme) => {
    const own = byId.get(programme.id);
    return own === undefined ? programme : { ...programme, figures: own };
  });
  const { sort, setSort, sorted } = useSort(rows, sortKeys, {
    key: 'programme',
    direction: 'ascending',
  });
  return (
    <DataTable
      caption="Programmes"
      captionHidden
      columns={figures === null ? columns : [...columns, ...figureColumns(figures.currency)]}
      rows={sorted}
      rowKey={(row) => row.id}
      {...(sort && { sort })}
      onSortChange={setSort}
    />
  );
}

function Programmes() {
  const { state, retry } = useLoad(loadProgrammes);
  const mayRead = useCan('grants.applications.read');
  const figures = useLoad(loadProgrammeFigures, mayRead).state;
  const [problem, setProblem] = useState<string[]>([]);
  const [imported, setImported] = useState<ProgrammeImport | null>(null);
  return (
    <>
      <PageHeader
        title="Programmes"
        description="Each programme is a grant you run, with its rounds, stages, rubrics and emails. Open one to set up its next round."
        actions={
          <>
            <ImportProgramme
              onProblem={setProblem}
              onLeftOut={(made) => {
                setImported(made);
                // The new draft is in the list below.
                if (made !== null) retry();
              }}
            />
            <LinkButton to={DECISION_REASONS_PATH}>Reasons for decisions</LinkButton>
            <LinkButton to={REFERENCE_QUESTIONS_PATH}>Reference questions</LinkButton>
            {mayRead && <LinkButton to={AGREEMENT_SIGNING_PATH}>Signing agreements</LinkButton>}
            {mayRead && <LinkButton to={CHANGE_KINDS_PATH}>Kinds of change</LinkButton>}
            <LinkButton to={NEW_PROGRAMME_PATH} variant="primary">
              New programme
            </LinkButton>
          </>
        }
      >
        <FileProblem title="We could not import this file" messages={problem} />
        <LeftOut made={imported} />
      </PageHeader>
      <WhenLoaded state={state} label="Loading programmes" retry={retry}>
        {({ programmes }) =>
          programmes.length === 0 ? (
            <EmptyState
              title="No programmes yet"
              action={<LinkButton to={NEW_PROGRAMME_PATH}>Create a programme</LinkButton>}
            >
              <p>
                A programme is one grant you run, such as Community Spaces Fund. Create one, then
                add a round with its dates, budget and stages.
              </p>
            </EmptyState>
          ) : (
            <ProgrammeTable
              programmes={programmes}
              figures={figures.status === 'ready' ? figures.value : null}
            />
          )
        }
      </WhenLoaded>
    </>
  );
}

/** The funder's programmes, each with the round it is running now and what it has awarded and paid. */
export default function ProgrammesPage() {
  return (
    <ManagePage title="Programmes">
      <Programmes />
    </ManagePage>
  );
}
