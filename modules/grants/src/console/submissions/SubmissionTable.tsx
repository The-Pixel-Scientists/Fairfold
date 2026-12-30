// SPDX-License-Identifier: AGPL-3.0-or-later

import { DataTable, Link, Tag } from '@pixel-scientists/ui';
import type { Column, RowSelection, SortState } from '@pixel-scientists/ui';

import type { Outcome, SubmissionSummary } from '../../contracts/index.ts';
import { useOutcomeWord } from '../wording.ts';
import { submissionPath } from './paths.ts';
import { EligibilityTag, formatDay, nextStep, StatusTag } from './words.tsx';

export interface SubmissionTableProps {
  submissions: readonly SubmissionSummary[];
  /** The list's own search string, which a submission's address carries so its page can come back to this list. */
  search: string;
  /** Without it, the rows cannot be chosen. */
  selection?: RowSelection<SubmissionSummary>;
  sort: SortState;
  onSortChange: (sort: SortState) => void;
  onOpen: (submission: SubmissionSummary) => void;
  onHelp: () => void;
}

const wrap = 'block min-w-40 max-w-80 wrap-anywhere whitespace-normal';

function columns(
  search: string,
  outcomeWord: (outcome: Outcome) => string,
): readonly Column<SubmissionSummary>[] {
  return [
    {
      key: 'organisation',
      header: 'Organisation',
      rowHeader: true,
      sortable: true,
      cell: (submission) => (
        <span className={`${wrap} flex flex-col`}>
          <Link to={submissionPath(submission.id, search)}>{submission.organisation.name}</Link>
          <span className="text-sm font-normal text-muted">{submission.programme.title}</span>
        </span>
      ),
    },
    {
      key: 'round',
      header: 'Round',
      sortable: true,
      cell: (submission) => submission.round.title,
    },
    {
      key: 'stage',
      header: 'Stage',
      sortable: true,
      cell: (submission) => submission.stage.name,
    },
    {
      key: 'submitted',
      header: 'Submitted',
      sortable: true,
      cell: (submission) => (
        <span className="flex items-center gap-2">
          {formatDay(submission.submittedAt)}
          {submission.late && <Tag tone="warning">Late</Tag>}
        </span>
      ),
    },
    {
      key: 'eligibility',
      header: 'Eligibility',
      cell: (submission) => (
        <EligibilityTag outcome={submission.eligibility} asked={submission.eligibilityAsked} />
      ),
    },
    {
      key: 'status',
      header: 'Status and next step',
      cell: (submission) => (
        <div className="flex flex-col items-start gap-1">
          <StatusTag status={submission.status} decision={submission.decision} />
          <span className="max-w-48 min-w-32 text-sm wrap-anywhere whitespace-normal text-muted">
            {nextStep(submission, outcomeWord)}
          </span>
        </div>
      ),
    },
  ];
}

/** The submissions as a dense table. Each row opens with Enter and, where allowed, is chosen with Space. */
export function SubmissionTable({
  submissions,
  search,
  selection,
  sort,
  onSortChange,
  onOpen,
  onHelp,
}: SubmissionTableProps) {
  const outcomeWord = useOutcomeWord();
  return (
    <DataTable
      caption="Submissions"
      captionHidden
      columns={columns(search, outcomeWord)}
      rows={submissions}
      rowKey={(submission) => submission.id}
      sort={sort}
      onSortChange={onSortChange}
      onOpenRow={onOpen}
      onHelp={onHelp}
      {...(selection && { selection })}
    />
  );
}
