// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An unreleased award's standing with the organisation's delegated authority
// (#334), beside the decision: what it needs before release, a way to the
// approval request, asking again, and naming the board's decision where a
// board decides awards of its size.

import {
  Button,
  Dialog,
  DialogClose,
  EmptyState,
  FormField,
  Link,
  LoadingState,
  Select,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import type { AwardAuthority as Standing } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { problemLines } from '../assessment/problems.ts';
import { Failure } from './Failure.tsx';
import { askApproval, linkBoardDecision, loadBoardChoices } from './loaders.ts';
import { AuthorityTag, authorityWords } from './words.tsx';

const SELECT_ID = 'award-board-decision';

function BoardForm({
  submissionId,
  updatedAt,
  current,
  onDone,
  onCancel,
}: {
  submissionId: string;
  updatedAt: string | null;
  current: string | null;
  onDone: (standing: Standing) => void;
  onCancel: () => void;
}) {
  const { state, retry } = useLoad(loadBoardChoices, submissionId);
  const opened = useOpened({ updatedAt });
  const [chosen, setChosen] = useState(current ?? '');
  const [failure, setFailure] = useState<readonly string[]>([]);
  const [unchosen, setUnchosen] = useState(false);
  const [pending, setPending] = useState(false);

  async function save() {
    if (pending) return;
    if (chosen === '') {
      setUnchosen(true);
      document.getElementById(SELECT_ID)?.focus();
      return;
    }
    setPending(true);
    setFailure([]);
    try {
      onDone(await opened((options) => linkBoardDecision(submissionId, chosen, options)));
    } catch (error) {
      setFailure(problemLines(error));
    } finally {
      setPending(false);
    }
  }

  if (state.status === 'loading') {
    return (
      <>
        <LoadingState label="Loading the board’s decisions" />
        <DialogClose />
      </>
    );
  }
  if (state.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-body text-danger">{state.message}</p>
        <Button onClick={retry}>Try again</Button>
        <DialogClose />
      </div>
    );
  }
  const { boardDecisions: choices, cameInOn } = state.value;
  const since = choices.filter((choice) => choice.decidedOn >= cameInOn);
  const earlier = choices.filter((choice) => choice.decidedOn < cameInOn);
  const options = (list: typeof choices) =>
    list.map((choice) => (
      <option key={choice.id} value={choice.id}>
        {`${choice.board}: ${choice.title} (${choice.outcome}, ${formatDate(choice.decidedOn)})`}
      </option>
    ));
  if (choices.length === 0) {
    return (
      <EmptyState
        title="No decisions to choose from"
        action={<Button onClick={onCancel}>Close</Button>}
      >
        <p>
          Governance has no decision by the board that approves this award. Record it there first,
          then come back to name it here.
        </p>
      </EmptyState>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Failure lines={failure} />
      <FormField
        id={SELECT_ID}
        label="The board’s decision"
        hint={`Only approvals by the boards that decide awards of this size are listed, and not those about another organisation. Those made since this application came in, on ${formatDate(cameInOn)}, come first.`}
        error={
          unchosen && chosen === '' ? 'Choose the decision that approves this award.' : undefined
        }
      >
        <Select
          value={chosen}
          onChange={(event) => {
            setChosen(event.currentTarget.value);
            setUnchosen(false);
          }}
        >
          <option value="">Choose a decision</option>
          {earlier.length === 0 ? (
            options(since)
          ) : (
            <>
              {since.length > 0 && (
                <optgroup label="Made since the application came in">{options(since)}</optgroup>
              )}
              <optgroup label="Made before the application came in">{options(earlier)}</optgroup>
            </>
          )}
        </Select>
      </FormField>
      {earlier.some(({ id }) => id === chosen) && (
        <p role="status" className="text-sm text-ink">
          This decision was made before the application came in. Name it only if it is the one that
          approved this award.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Name this decision
        </Button>
      </div>
    </form>
  );
}

/** What an unreleased award still needs under the delegated authority, and the ways to give it. */
export function AwardAuthority({
  submissionId,
  updatedAt,
  organisation,
  standing,
  onChanged,
}: {
  submissionId: string;
  /** When the decision last changed, or null where the server does not say. */
  updatedAt: string | null;
  organisation: string;
  standing: Standing;
  onChanged: (notice: string) => void;
}) {
  const words = authorityWords(standing);
  const opensRequest = useCan('platform.approvals.read');
  const [naming, setNaming] = useState(false);
  const [failure, setFailure] = useState<readonly string[]>([]);
  const [pending, setPending] = useState(false);
  const board = standing.state === 'board' || standing.state === 'board_linked';
  const canAsk =
    standing.state === 'not_asked' ||
    standing.state === 'rejected' ||
    standing.state === 'withdrawn';

  async function ask() {
    if (pending) return;
    setPending(true);
    setFailure([]);
    try {
      await askApproval(submissionId);
      onChanged(`Approval asked for the award to ${organisation}.`);
    } catch (error) {
      setFailure(problemLines(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="award-authority" className="flex flex-col items-start gap-2">
      <h3 id="award-authority" className="text-sm font-semibold text-ink">
        Delegated authority
      </h3>
      <AuthorityTag authority={standing} />
      <p className="text-sm text-muted">{words.detail}</p>
      <Failure lines={failure} />
      <div className="flex flex-wrap items-center gap-2">
        {standing.requestId !== null && standing.state !== 'own' && !board && opensRequest && (
          <Link to={`/approvals/${standing.requestId}`}>Open the approval request</Link>
        )}
        {canAsk && (
          <Button
            aria-disabled={pending || undefined}
            onClick={() => {
              void ask();
            }}
          >
            {standing.state === 'not_asked' ? 'Ask for approval' : 'Ask again'}
          </Button>
        )}
        {board && (
          <Button
            onClick={() => {
              setNaming(true);
            }}
          >
            {standing.boardDecision === null
              ? 'Name the board’s decision'
              : 'Change the board’s decision'}
          </Button>
        )}
      </div>
      <Dialog
        open={naming}
        onOpenChange={setNaming}
        title="Name the board’s decision"
        description={<>The decision in Governance that approves the award to {organisation}.</>}
      >
        {naming && (
          <BoardForm
            submissionId={submissionId}
            updatedAt={updatedAt}
            current={standing.boardDecision?.id ?? null}
            onCancel={() => {
              setNaming(false);
            }}
            onDone={() => {
              setNaming(false);
              onChanged(`The board’s decision is named on the award to ${organisation}.`);
            }}
          />
        )}
      </Dialog>
    </section>
  );
}
