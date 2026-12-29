// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every candidate at a step beside every criterion, as the panel scored
// them. In the order they applied: the averages are for the panel to talk
// over, and nothing here ranks anyone or moves them on.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { DataTable, Notice, Tag, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { count, FilterSelect, None } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import { steps } from '../contracts/index.ts';
import type { ScoreBoard as Board, Step } from '../contracts/index.ts';
import { loadScoreBoard } from './loaders.ts';
import { CandidateLink } from './tables.tsx';
import { stageTones, stepWords } from './words.ts';

type Row = Board['candidates'][number];

/** Scorers this far apart, in points, are worth talking over. */
const APART = 2;

const oneFigure = (value: number): string => formatNumber(value, { maximumFractionDigits: 1 });

const columnsOf = (board: Board): readonly Column<Row>[] => [
  {
    key: 'who',
    header: 'Candidate',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-72 min-w-32 wrap-anywhere whitespace-normal">
        <CandidateLink candidate={row} />
      </span>
    ),
  },
  {
    key: 'stage',
    header: 'Stage now',
    cell: (row) => <Tag tone={stageTones[row.stage.kind]}>{row.stage.name}</Tag>,
  },
  {
    key: 'scored',
    header: 'Scored by',
    align: 'end',
    cell: (row) => `${count(row.scored)} of ${count(board.scorersNeeded)}`,
  },
  ...board.criteria.map((criterion, index): Column<Row> => ({
    key: criterion.id,
    header: criterion.name,
    align: 'end',
    cell: (row) => {
      const value = row.averages[index] ?? null;
      return value === null ? (
        <None words={row.shown ? 'Not scored' : 'Shown once you send your own'} />
      ) : (
        oneFigure(value)
      );
    },
  })),
  {
    key: 'average',
    header: 'Average',
    align: 'end',
    cell: (row) =>
      row.average === null ? (
        <None words={row.shown ? 'Not scored' : 'Shown once you send your own'} />
      ) : (
        <span className="font-semibold">{oneFigure(row.average)}</span>
      ),
  },
  {
    key: 'spread',
    header: 'Gap between scorers',
    align: 'end',
    cell: (row) =>
      row.spread === null ? (
        <None words="Fewer than two scores" />
      ) : row.spread >= APART ? (
        <Tag tone="warning">{oneFigure(row.spread)}</Tag>
      ) : (
        oneFigure(row.spread)
      ),
  },
];

function Shown({ board }: { board: Board }) {
  const heldBack = board.candidates.filter((row) => !row.shown).length;
  return (
    <div className="flex flex-col gap-4">
      {heldBack > 0 && (
        <Notice title="Some scores are held back from you">
          {`You are on this panel, and have still to score ${count(heldBack)} of them. You see what others gave once you send your own.`}
        </Notice>
      )}
      <p className="max-w-prose text-body text-muted">
        {`In the order people applied. Scores run from 0, “${board.scoreWords[0] ?? ''}”, to ${String(board.scoreWords.length - 1)}, “${board.scoreWords.at(-1) ?? ''}”. A wide gap between scorers is worth talking over before you decide.`}
      </p>
      <DataTable
        caption="Scores for each candidate on each criterion"
        captionHidden
        columns={columnsOf(board)}
        rows={board.candidates}
        rowKey={(row) => row.id}
        empty={<p className="text-body text-muted">Nobody is at this step yet.</p>}
      />
    </div>
  );
}

export function ScoreBoardPanel({ vacancyId, first }: { vacancyId: string; first: Step }) {
  const [step, setStep] = useState<Step>(first);
  const { state, retry } = useLoad(
    useCallback((at: Step) => loadScoreBoard(vacancyId, at), [vacancyId]),
    step,
  );
  return (
    <div className="flex flex-col gap-4">
      <FilterSelect
        label="Scores from"
        all={stepWords.sift}
        value={step === 'sift' ? '' : step}
        options={steps
          .filter((value) => value !== 'sift')
          .map((value) => ({ value, label: stepWords[value] }))}
        onChange={(value) => {
          setStep(value === 'interview' ? 'interview' : 'sift');
        }}
      />
      <WhenLoaded state={state} label="Loading the scores" retry={retry}>
        {(board) => <Shown board={board} />}
      </WhenLoaded>
    </div>
  );
}
