// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ApprovalDecisionDialog,
  Button,
  ConfirmButton,
  formatTime,
  Link,
  LongText,
  Notice,
  PageHeader,
  Panel,
  SummaryList,
  Tag,
  useAction,
  useLoad,
  useStepUp,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { moveStatusLabels, moveWarningLabels } from '../contracts/index.ts';
import type { Move } from '../contracts/index.ts';
import { approveMove, loadMove, rejectMove, withdrawMove } from './loaders.ts';
import { FundsScreen, useParam } from './parts.tsx';
import { fundPath, FUNDS_PATH, MOVES_PATH } from './paths.ts';
import { count, money, moveTones } from './words.ts';

function MoveRecord({ loaded }: { loaded: Move }) {
  const [move, setMove] = useState(loaded);
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const { approval } = move;
  const waiting = move.status === 'requested';
  const worse = move.now?.worse === true;
  // Today's, while it waits: what was found when it was asked for may no longer be so (#1107).
  const warnings = move.now?.warnings ?? move.warnings;
  const side = (place: Move['from']) => (
    <>
      <Link to={fundPath(place.fundId)}>{place.fundName}</Link>, {place.periodName}
    </>
  );
  return (
    <>
      <PageHeader
        title={`Move of ${money(move.amountMinor, move.currency)}`}
        eyebrow={<Tag tone={moveTones[move.status]}>{moveStatusLabels[move.status]}</Tag>}
        breadcrumbs={[
          { label: 'Fund Accounting', to: FUNDS_PATH },
          { label: 'Moves', to: MOVES_PATH },
          { label: money(move.amountMinor, move.currency) },
        ]}
        actions={
          waiting && (
            <>
              {approval.canWithdraw && (
                // Once withdrawn it cannot be approved: the money only moves if it is asked for again.
                <ConfirmButton
                  label="Withdraw move"
                  title={`Withdraw the move of ${money(move.amountMinor, move.currency)}?`}
                  detail="Nobody will be asked to approve it, and the budgets stay as they are. To move the money after all, you would have to ask again."
                  submit="Withdraw move"
                  action={() => withdrawMove(move.id)}
                  stepUp={stepUp}
                  onDone={(settled) => {
                    setMove(settled);
                    action.say('Move withdrawn. The budgets stay as they are.');
                  }}
                />
              )}
              {approval.canDecide && (
                <>
                  <Button
                    onClick={() => {
                      setDeciding('reject');
                    }}
                  >
                    Reject move
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setDeciding('approve');
                    }}
                  >
                    Approve move
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      {action.said}
      {warnings.length > 0 && (
        <Notice
          tone="warning"
          title={waiting ? 'Check this before you decide' : 'What the approver was told'}
        >
          {worse && <p>This has become worse since the move was asked for.</p>}
          {warnings.map((warning) => (
            <p key={warning}>{moveWarningLabels[warning]}</p>
          ))}
          {move.now !== null && move.now.freeAfterMinor < 0 && (
            <p>
              As things stand today, {move.from.fundName} would be{' '}
              {money(-move.now.freeAfterMinor, move.currency)} below nothing in{' '}
              {move.from.periodName}.
            </p>
          )}
        </Notice>
      )}
      <Panel title="The move">
        <SummaryList
          items={[
            { term: 'From', value: side(move.from) },
            { term: 'To', value: side(move.to) },
            { term: 'Amount', value: money(move.amountMinor, move.currency) },
            { term: 'Why', value: <LongText>{move.reason}</LongText> },
            {
              term: 'Asked for',
              value: `${formatTime(move.createdAt)}${move.requestedBy === null ? '' : ` by ${move.requestedBy}`}`,
            },
            {
              term: 'Approvals',
              value: `${count(approval.approvals, 'approval')} of ${String(approval.requiredApprovals)} needed`,
            },
            ...(move.settledAt === null
              ? []
              : [
                  {
                    term: moveStatusLabels[move.status],
                    value: `${formatTime(move.settledAt)}${move.settledBy === null ? '' : ` by ${move.settledBy}`}`,
                  },
                ]),
          ]}
        />
        {waiting && !approval.canDecide && (
          <p className="mt-4 text-body text-muted">
            {approval.canWithdraw
              ? 'You asked for this, so someone else must approve it.'
              : 'It is waiting for someone who approves moves.'}
          </p>
        )}
      </Panel>
      {deciding !== null && (
        <ApprovalDecisionDialog
          kind={deciding}
          submit={
            deciding === 'reject' ? 'Reject move' : worse ? 'Approve move anyway' : 'Approve move'
          }
          about={`${money(move.amountMinor, move.currency)} from ${move.from.fundName} to ${move.to.fundName}.${
            deciding === 'approve' && worse && move.now !== null
              ? ` It would leave ${move.from.fundName} ${money(-move.now.freeAfterMinor, move.currency)} below nothing, which it did not when it was asked for.`
              : ''
          }`}
          paused={stepUp.asking}
          onClose={() => {
            setDeciding(null);
          }}
          onDecide={async (decision) => {
            const settled = await stepUp.run(() =>
              decision.kind === 'reject'
                ? rejectMove(move.id, { reasonCode: decision.reasonCode })
                : approveMove(move.id, worse),
            );
            if (settled === null) return false;
            setMove(settled);
            setDeciding(null);
            action.say(
              settled.status === 'applied'
                ? 'Move approved. Both budgets have changed.'
                : settled.status === 'rejected'
                  ? 'Move rejected. The budgets stay as they are.'
                  : 'Your approval is recorded. It still needs another.',
            );
            return true;
          }}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

/** One move between budgets, and the decision on it. */
export default function MovePage() {
  const moveId = useParam('moveId');
  const { state, retry } = useLoad(loadMove, moveId);
  return (
    <FundsScreen title="Move between budgets">
      <WhenLoaded state={state} label="Loading this move" retry={retry}>
        {(move) => <MoveRecord key={move.id} loaded={move} />}
      </WhenLoaded>
    </FundsScreen>
  );
}
