// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asking somebody to sign a bid off before it goes, and signing it off.
// What was asked for is kept as it stood, so a bid changed since needs it
// again. The person signing confirms it is them.

import { call } from '@pixel-scientists/domain/api';
import { rejectionReasons } from '@pixel-scientists/domain/workflow';
import {
  Button,
  Panel,
  rejectionReasonLabels,
  SummaryList,
  Tag,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { askSignOff, decideSignOff, withdrawSignOff } from '../contracts/index.ts';
import type { Bid, SignOffDecision } from '../contracts/index.ts';
import { SelectField } from './Fields.tsx';
import { ConfirmDialog, FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';
import { useStepUp } from './useStepUp.tsx';
import type { StepUp } from './useStepUp.tsx';
import { formatDay, money, signOffTones, signOffWords } from './words.ts';

type Decide = (decision: SignOffDecision) => Promise<void>;

function TurnBackDialog({ decide, onClose }: { decide: Decide; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const form = useSubmit(
    ['reasonCode'],
    naming(topField, async () => {
      const reasonCode = rejectionReasons.find((code) => code === reason);
      if (reasonCode === undefined) {
        return refuse([{ field: 'body.reasonCode', message: 'Choose a reason.' }]);
      }
      await decide({ outcome: 'turn_back', reasonCode });
    }),
  );
  return (
    <FormDialog
      title="Turn this bid back?"
      description="It can be changed and put forward again. Your decision is kept under your name."
      submit="Turn it back"
      form={form}
      onClose={onClose}
    >
      <SelectField
        id="reasonCode"
        label="Why"
        hint="Say more in a note on the bid."
        form={form}
        value={reason}
        onChange={setReason}
      >
        <option value="">Choose a reason</option>
        {rejectionReasons.map((code) => (
          <option key={code} value={code}>
            {rejectionReasonLabels[code]}
          </option>
        ))}
      </SelectField>
    </FormDialog>
  );
}

function Latest({ bid }: { bid: Bid }) {
  const { latest } = bid.signOff;
  if (latest === null) return null;
  return (
    <SummaryList
      items={[
        {
          term: 'Put forward',
          value: `${formatDay(latest.askedAt)}, by ${latest.askedBy.name ?? 'a former member'}`,
        },
        { term: 'Asking for', value: money(latest.askedMinor, bid.currency) },
        {
          term: 'Signed off by',
          value:
            latest.signedOffBy.length === 0
              ? 'Nobody yet'
              : latest.signedOffBy.map(({ name }) => name ?? 'A former member').join(', '),
        },
        ...(latest.approvalsNeeded > 1
          ? [
              {
                term: 'How many must',
                value: `${String(latest.approvals)} of ${String(latest.approvalsNeeded)} so far`,
              },
            ]
          : []),
      ]}
    />
  );
}

export function SignOffPanel({
  bid,
  onChanged,
}: {
  bid: Bid;
  onChanged: (bid: Bid, words: string) => void;
}) {
  const write = useCan('finder.bids.manage');
  const step: StepUp = useStepUp();
  const [open, setOpen] = useState<'ask' | 'sign' | 'back' | 'withdraw' | null>(null);
  const { signOff } = bid;
  const { state } = signOff;
  const params = { bidId: bid.id };
  const close = () => {
    setOpen(null);
  };
  const decide: Decide = async (decision) => {
    const after = await step.run(() => call(decideSignOff, { params, body: decision }));
    close();
    if (after === null) return;
    onChanged(after, decision.outcome === 'sign_off' ? 'Signed off.' : 'Turned back.');
  };
  const canAsk =
    write &&
    bid.stage.kind === 'preparing' &&
    ['not_needed', 'needed', 'changed', 'turned_back'].includes(state);
  if (state === 'not_needed' && signOff.latest === null && !canAsk) return null;
  return (
    <Panel
      title="Signing off"
      actions={
        <>
          {canAsk && (
            <Button
              onClick={() => {
                setOpen('ask');
              }}
            >
              {signOff.latest === null ? 'Put forward' : 'Put forward again'}
            </Button>
          )}
          {signOff.canWithdraw && (
            <Button
              onClick={() => {
                setOpen('withdraw');
              }}
            >
              Take it back
            </Button>
          )}
          {signOff.canDecide && (
            <>
              <Button
                onClick={() => {
                  setOpen('back');
                }}
              >
                Turn back
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setOpen('sign');
                }}
              >
                Sign off
              </Button>
            </>
          )}
        </>
      }
    >
      <div>
        <Tag tone={signOffTones[state]}>{signOffWords[state]}</Tag>
      </div>
      <Latest bid={bid} />
      {step.dialog}
      {open === 'ask' && (
        <ConfirmDialog
          title="Put this bid forward to be signed off?"
          description="It stays as it is while it waits. Take it back if it needs changing."
          submit="Put it forward"
          action={async () => {
            const after = await call(askSignOff, { params });
            close();
            onChanged(after, 'Put forward to be signed off.');
          }}
          onClose={close}
        />
      )}
      {open === 'withdraw' && (
        <ConfirmDialog
          title="Take this bid back?"
          description="Nobody can sign it off until it is put forward again."
          submit="Take it back"
          action={async () => {
            const after = await call(withdrawSignOff, { params });
            close();
            onChanged(after, 'Taken back. You can change it now.');
          }}
          onClose={close}
        />
      )}
      {open === 'sign' && !step.asking && (
        <ConfirmDialog
          title="Sign this bid off?"
          description={`It asks ${bid.funder.name} for ${
            signOff.latest === null ? 'money' : money(signOff.latest.askedMinor, bid.currency)
          }. Your decision is kept under your name.`}
          submit="Sign off"
          action={() => decide({ outcome: 'sign_off' })}
          onClose={close}
        />
      )}
      {open === 'back' && !step.asking && <TurnBackDialog decide={decide} onClose={close} />}
    </Panel>
  );
}
