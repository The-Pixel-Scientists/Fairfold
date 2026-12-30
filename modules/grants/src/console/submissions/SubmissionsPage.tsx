// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  BulkActionBar,
  Button,
  buttonClassName,
  EmptyState,
  Link,
  LoadingState,
  Notice,
  PageHeader,
  ShortcutsDialog,
  useAnnounceResult,
  useCan,
  useLoad,
  useNavigate,
  useSearch,
} from '@pixel-scientists/ui';
import type { ShortcutGroup, SortState } from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import { submissionQuerySchema } from '../../contracts/index.ts';
import type { SubmissionPage, SubmissionQuery } from '../../contracts/index.ts';
import { AssignActions } from '../assessment/AssignActions.tsx';
import { useBoardPack } from '../export/useBoardPack.tsx';
import { reviewersPath, spreadPath } from '../assessment/paths.ts';
import { PROGRAMMES_PATH } from '../programme/paths.ts';
import { Filters } from './Filters.tsx';
import { loadProgrammes } from './loaders.ts';
import { MoveDialog } from './MoveDialog.tsx';
import type { Moved } from './MoveDialog.tsx';
import { submissionPath, submissionsPath } from './paths.ts';
import { LabelDialog } from './views/LabelDialog.tsx';
import { OwnerDialog } from './views/OwnerDialog.tsx';
import { SavedViews } from './views/SavedViews.tsx';
import type { OwnerMode } from './views/OwnerDialog.tsx';
import type { LabelMode } from './views/LabelDialog.tsx';
import { LABELS_PATH } from './views/paths.ts';
import {
  filterSearchOf,
  isFiltered,
  orderOf,
  searchOf,
  sortOf,
  withCursor,
  withFilter,
  withSort,
} from './query.ts';
import { AsksLink } from '../colleagues/AsksLink.tsx';
import { UNDER_WAY_PATH } from '../finance/paths.ts';
import { WaitingLink } from './messages/WaitingLink.tsx';
import { ReadPage } from './ReadPage.tsx';
import { SubmissionTable } from './SubmissionTable.tsx';
import { useSubmissionPage } from './useSubmissionPage.ts';
import { countOf } from './words.tsx';

const shortcuts: readonly ShortcutGroup[] = [
  {
    title: 'In the table',
    shortcuts: [
      { keys: ['Arrow up', 'Arrow down'], does: 'Move to the row above or below' },
      { keys: ['Home', 'End'], does: 'Move to the first or last row' },
      { keys: ['Enter'], does: 'Open the submission' },
      { keys: ['Space'], does: 'Select or deselect the submission' },
      { keys: ['?'], does: 'Show these shortcuts' },
    ],
  },
];

const NO_MATCHES = 'No submissions match these filters';

const noun = { one: 'submission', other: 'submissions' };

interface ResultsProps {
  query: SubmissionQuery;
  page: SubmissionPage;
  /** Where focus goes when the person turned to this page or sorted the list: its top, or the heading pressed. */
  arriving: 'top' | 'heading' | null;
  /** Called with the address of the page the person is turning to. */
  onTurn: (search: string) => void;
  onSort: (sort: SortState) => void;
  /** Called once the page has taken focus, so going Back to it later does not. */
  onArrived: () => void;
  reload: () => void;
  onShortcuts: () => void;
}

/** How many submissions the list holds, and how many of them this page shows. */
const shownOf = (query: SubmissionQuery, page: SubmissionPage) =>
  query.cursor === undefined && page.nextCursor === null
    ? countOf(page.total)
    : `Showing ${String(page.submissions.length)} on this page, ${countOf(page.total)} in all`;

/** One page of the list. It is remounted for each address, so a selection never outlives its page. */
function Results({
  query,
  page,
  arriving,
  onTurn,
  onSort,
  onArrived,
  reload,
  onShortcuts,
}: ResultsProps) {
  const navigate = useNavigate();
  const canMove = useCan('grants.applications.triage');
  const canAssign = useCan('grants.reviews.assign');
  const canExport = useCan('grants.applications.export');
  const canChoose = canMove || canAssign || canExport;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [labelling, setLabelling] = useState<LabelMode | null>(null);
  const [owning, setOwning] = useState<OwnerMode | null>(null);
  const [notice, setNotice] = useState('');
  const summary = useRef<HTMLParagraphElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const search = searchOf(query);
  const first = searchOf(withCursor(query, undefined));
  const next = searchOf(withCursor(query, page.nextCursor ?? undefined));
  const chosen = page.submissions.filter(({ id }) => selected.has(id));
  const boardPack = useBoardPack(chosen.map(({ id }) => id));

  useEffect(() => {
    if (arriving === null) return;
    if (arriving === 'top') summary.current?.focus();
    else table.current?.querySelector<HTMLElement>('th[aria-sort] button')?.focus();
    onArrived();
  }, [arriving, onArrived]);

  useEffect(() => {
    if (notice !== '') status.current?.focus();
  }, [notice]);

  function moved({ moved: count, waiting, count: total, stageName }: Moved) {
    const already = total - count - waiting;
    setNotice(
      `${countOf(count)} moved to ${stageName}.` +
        (waiting > 0 ? ` ${countOf(waiting)} now wait for sign-off before they move.` : '') +
        (already > 0 ? ` ${countOf(already)} already in ${stageName} stayed there.` : ''),
    );
    setSelected(new Set());
    setMoving(false);
    reload();
  }

  return (
    <>
      <p ref={summary} tabIndex={-1} className="text-body text-muted">
        {shownOf(query, page)}
      </p>
      {canChoose && (
        <BulkActionBar
          count={chosen.length}
          noun={noun}
          onClear={() => {
            setSelected(new Set());
          }}
        >
          {canMove && (
            <Button
              onClick={() => {
                setMoving(true);
              }}
            >
              Move to stage
            </Button>
          )}
          {canMove &&
            (['assign', 'clear'] as const).map((mode) => (
              <Button
                key={mode}
                onClick={() => {
                  setOwning(mode);
                }}
              >
                {mode === 'assign' ? 'Assign owner' : 'Clear owner'}
              </Button>
            ))}
          {canMove &&
            (['add', 'remove'] as const).map((mode) => (
              <Button
                key={mode}
                onClick={() => {
                  setLabelling(mode);
                }}
              >
                {mode === 'add' ? 'Add labels' : 'Remove labels'}
              </Button>
            ))}
          <AssignActions
            chosen={chosen}
            onDone={(message) => {
              setNotice(message);
              setSelected(new Set());
            }}
          />
          {boardPack.action}
        </BulkActionBar>
      )}
      {canChoose && boardPack.progress}
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className="rounded-md border border-divider bg-success-soft px-3 py-2 text-body text-ink empty:hidden"
      >
        {notice}
      </p>
      <div ref={table}>
        <SubmissionTable
          submissions={page.submissions}
          search={search}
          {...(canChoose && {
            selection: {
              selected,
              onSelectedChange: setSelected,
              label: (submission) => `Select ${submission.organisation.name}`,
            },
          })}
          sort={sortOf(query)}
          onSortChange={onSort}
          onOpen={(submission) => {
            navigate(submissionPath(submission.id, search));
          }}
          onHelp={onShortcuts}
        />
      </div>
      <nav aria-label="Pages of submissions" className="flex flex-wrap items-center gap-2">
        {query.cursor !== undefined && (
          <Link
            to={submissionsPath(first)}
            className={buttonClassName()}
            onClick={() => {
              onTurn(first);
            }}
          >
            Back to the first page
          </Link>
        )}
        {page.nextCursor !== null && (
          <Link
            to={submissionsPath(next)}
            className={buttonClassName()}
            onClick={() => {
              onTurn(next);
            }}
          >
            Next page
          </Link>
        )}
      </nav>
      <LabelDialog
        open={labelling !== null && chosen.length > 0}
        mode={labelling ?? 'add'}
        onOpenChange={(open) => {
          if (!open) setLabelling(null);
        }}
        submissionIds={chosen.map(({ id }) => id)}
        onChanged={(message) => {
          setNotice(message);
          setSelected(new Set());
          setLabelling(null);
        }}
      />
      <OwnerDialog
        open={owning !== null && chosen.length > 0}
        mode={owning ?? 'assign'}
        onOpenChange={(open) => {
          if (!open) setOwning(null);
        }}
        submissionIds={chosen.map(({ id }) => id)}
        onChanged={(message) => {
          setNotice(message);
          setSelected(new Set());
          setOwning(null);
        }}
      />
      <MoveDialog
        open={moving && chosen.length > 0}
        onOpenChange={setMoving}
        selected={chosen}
        onMoved={moved}
        onExclude={(ids) => {
          setSelected(new Set([...selected].filter((id) => !ids.includes(id))));
        }}
      />
    </>
  );
}

function Submissions({ query }: { query: SubmissionQuery }) {
  const navigate = useNavigate();
  const { state, reload } = useSubmissionPage(query);
  const options = useLoad(loadProgrammes);
  const canAssign = useCan('grants.reviews.assign');
  const canManage = useCan('grants.programmes.manage');
  const [help, setHelp] = useState(false);
  const [turnedTo, setTurnedTo] = useState<{ search: string; to: 'top' | 'heading' } | null>(null);
  const arrived = useCallback(() => {
    setTurnedTo(null);
  }, []);
  const search = searchOf(query);
  const filtered = isFiltered(query);
  // Turning a page and sorting move focus to what changed, so only the filters are answered here.
  useAnnounceResult(
    filterSearchOf(query),
    state.status !== 'ready'
      ? null
      : state.value.submissions.length === 0
        ? NO_MATCHES
        : shownOf(query, state.value),
  );

  const go = (next: SubmissionQuery) => {
    navigate(submissionsPath(searchOf(next)));
  };
  const clear = () => {
    go(orderOf(query));
  };

  return (
    <>
      <PageHeader
        title="Submissions"
        description="Everything applicants have submitted, where each one stands and what needs doing next."
        actions={
          <>
            {canAssign && query.roundId !== undefined && (
              <>
                <Link to={reviewersPath(query.roundId)} className={buttonClassName()}>
                  Reviewers
                </Link>
                <Link to={spreadPath(query.roundId)} className={buttonClassName()}>
                  Score spread
                </Link>
              </>
            )}
            <Link to={UNDER_WAY_PATH} className={buttonClassName()}>
              Applications under way
            </Link>
            <WaitingLink />
            <AsksLink />
            {canManage && (
              <Link to={LABELS_PATH} className={buttonClassName()}>
                Labels
              </Link>
            )}
            <Button
              onClick={() => {
                setHelp(true);
              }}
            >
              Keyboard shortcuts
            </Button>
          </>
        }
      />
      <SavedViews query={query} onOpen={go} />
      <Filters
        query={query}
        programmes={
          options.state.status === 'loading'
            ? null
            : options.state.status === 'ready'
              ? options.state.value
              : []
        }
        onChange={(change) => {
          go(withFilter(query, change));
        }}
        onClear={clear}
      />
      {query.organisationId !== undefined && (
        <Notice
          tone="info"
          title={`Submissions from ${
            (state.status === 'ready'
              ? state.value.submissions[0]?.organisation.name
              : undefined) ?? 'one organisation'
          }`}
          action={
            <Link
              to={submissionsPath(
                searchOf({ ...query, organisationId: undefined, cursor: undefined }),
              )}
            >
              Show every submission
            </Link>
          }
        >
          Only this organisation&apos;s submissions are shown.
        </Notice>
      )}
      {query.applicantPersonId !== undefined && (
        <Notice
          tone="info"
          title="Submissions from one applicant"
          action={
            <Link
              to={submissionsPath(
                searchOf({ ...query, applicantPersonId: undefined, cursor: undefined }),
              )}
            >
              Show every submission
            </Link>
          }
        >
          Only the submissions this person made as the applicant are shown.
        </Notice>
      )}
      {state.status === 'loading' && (
        <LoadingState label="Loading submissions" className="rounded-lg bg-surface" />
      )}
      {state.status === 'failed' && (
        <EmptyState
          title="We could not load submissions"
          action={
            <div className="flex flex-wrap gap-2">
              <Button onClick={reload}>Try again</Button>
              {filtered && <Button onClick={clear}>Clear filters</Button>}
            </div>
          }
        >
          <p>{state.message}</p>
        </EmptyState>
      )}
      {state.status === 'ready' &&
        (state.value.submissions.length === 0 ? (
          <EmptyState
            title={filtered ? NO_MATCHES : 'No submissions yet'}
            action={
              filtered ? (
                <Button onClick={clear}>Clear filters</Button>
              ) : (
                <Link to={PROGRAMMES_PATH} className={buttonClassName()}>
                  Go to programmes
                </Link>
              )
            }
          >
            <p>
              {filtered
                ? 'Every filter narrows the list, so a submission has to match all of them. Remove one, or clear them all to see every submission.'
                : 'Submissions appear here as soon as applicants send in their applications. Open a round and share its link to start receiving them.'}
            </p>
          </EmptyState>
        ) : (
          <Results
            key={search}
            query={query}
            page={state.value}
            arriving={turnedTo?.search === search ? turnedTo.to : null}
            onTurn={(address) => {
              setTurnedTo({ search: address, to: 'top' });
            }}
            onSort={(sort) => {
              const sorted = searchOf(withSort(query, sort));
              setTurnedTo({ search: sorted, to: 'heading' });
              navigate(submissionsPath(sorted), { replace: true });
            }}
            onArrived={arrived}
            reload={reload}
            onShortcuts={() => {
              setHelp(true);
            }}
          />
        ))}
      <ShortcutsDialog
        open={help}
        onOpenChange={setHelp}
        groups={shortcuts}
        description="These work when a row of the table has focus. Press Tab to reach the table, then keep pressing it past the headings to reach the first row."
      />
    </>
  );
}

function InvalidAddress() {
  return (
    <>
      <PageHeader title="Submissions" />
      <EmptyState
        title="These filters are not valid"
        action={
          <Link to={submissionsPath()} className={buttonClassName()}>
            Show every submission
          </Link>
        }
      >
        <p>The address has a filter that does not exist or a value it cannot use.</p>
      </EmptyState>
    </>
  );
}

/** Every submission, filtered, a page at a time. The filters and the page are in the address. */
export default function SubmissionsPage() {
  const search = useSearch(submissionQuerySchema);
  return (
    <ReadPage title="Submissions" what="submissions">
      {search.success ? <Submissions query={search.data} /> : <InvalidAddress />}
    </ReadPage>
  );
}
