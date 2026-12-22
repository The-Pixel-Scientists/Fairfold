// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  CurrencyInput,
  EmptyState,
  ErrorSummary,
  FormField,
  Link,
  Notice,
  PageHeader,
  Panel,
  Select,
  Textarea,
  useCan,
  useLoad,
  useNavigate,
  usePagedList,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { fundsMessages, isBound, moveWarningLabels } from '../contracts/index.ts';
import type { FundRow, Period } from '../contracts/index.ts';
import { minorOf, refuse } from './BudgetDialog.tsx';
import { loadMoveForm, requestMove } from './loaders.ts';
import { FundsScreen } from './parts.tsx';
import { FUNDS_PATH, movePath, MOVES_PATH } from './paths.ts';
import { periodOption } from './words.ts';

const FIELDS = [
  'fromFundId',
  'fromPeriodId',
  'toFundId',
  'toPeriodId',
  'amountMinor',
  'reason',
] as const;

function MoveForm({
  funds,
  periods: every,
  from,
}: {
  funds: readonly FundRow[];
  periods: readonly Period[];
  from: string;
}) {
  const navigate = useNavigate();
  const periods = every.filter((period) => period.closedAt === null);
  const now = (periods.find((period) => period.current) ?? periods[0])?.id ?? '';
  const [fromFundId, setFromFund] = useState(funds.some((fund) => fund.id === from) ? from : '');
  const [toFundId, setToFund] = useState('');
  const [fromPeriodId, setFromPeriod] = useState(now);
  const [toPeriodId, setToPeriod] = useState(now);
  const [amount, setAmount] = useState<unknown>(null);
  const [reason, setReason] = useState('');
  const source = funds.find((fund) => fund.id === fromFundId);
  const currency = source?.currency ?? 'GBP';
  const form = useSubmit(FIELDS, async () => {
    if (fromFundId === '') refuse('fromFundId', fundsMessages.fund);
    if (toFundId === '') refuse('toFundId', fundsMessages.fund);
    const move = await requestMove({
      fromFundId,
      fromPeriodId,
      toFundId,
      toPeriodId,
      amountMinor: minorOf(amount) ?? refuse('amountMinor', fundsMessages.amount),
      reason,
    });
    navigate(movePath(move.id));
  });

  const fundField = (
    id: 'fromFundId' | 'toFundId',
    label: string,
    value: string,
    set: (value: string) => void,
    offered: readonly FundRow[],
  ) => (
    <FormField id={id} label={label} error={form.errorFor(id)} className="w-96 max-w-full">
      <Select
        value={value}
        onChange={(event) => {
          set(event.currentTarget.value);
        }}
      >
        <option value="">Choose a fund</option>
        {offered.map((fund) => (
          <option key={fund.id} value={fund.id}>
            {fund.name} ({fund.type.label})
          </option>
        ))}
      </Select>
    </FormField>
  );
  const periodField = (
    id: 'fromPeriodId' | 'toPeriodId',
    label: string,
    value: string,
    set: (value: string) => void,
  ) => (
    <FormField id={id} label={label} error={form.errorFor(id)} className="w-64 max-w-full">
      <Select
        value={value}
        onChange={(event) => {
          set(event.currentTarget.value);
        }}
      >
        {periods.map((period) => (
          <option key={period.id} value={period.id}>
            {periodOption(period)}
          </option>
        ))}
      </Select>
    </FormField>
  );

  if (funds.length === 0 || periods.length === 0) {
    return (
      <EmptyState title="There is nothing to move yet">
        <p>Add a period and a fund, and set its budget, before moving money between budgets.</p>
      </EmptyState>
    );
  }
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The move">
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-start gap-4">
            {fundField('fromFundId', 'Take from', fromFundId, setFromFund, funds)}
            {periodField('fromPeriodId', 'In its budget for', fromPeriodId, setFromPeriod)}
          </div>
          {source !== undefined && isBound(source.type.treatment) && (
            <Notice tone="warning" title="Check the donor allows this">
              {moveWarningLabels.from_bound}
            </Notice>
          )}
          <div className="flex flex-wrap items-start gap-4">
            {fundField(
              'toFundId',
              'Give to',
              toFundId,
              setToFund,
              funds.filter((fund) => source === undefined || fund.currency === source.currency),
            )}
            {periodField('toPeriodId', 'Added to its budget for', toPeriodId, setToPeriod)}
          </div>
          <FormField id="amountMinor" label="Amount" error={form.errorFor('amountMinor')}>
            <CurrencyInput key={currency} value={amount} onChange={setAmount} currency={currency} />
          </FormField>
          <FormField
            id="reason"
            label="Why the money should move"
            hint="Whoever approves it reads this, and it stays on the record."
            error={form.errorFor('reason')}
          >
            <Textarea
              rows={4}
              value={reason}
              onChange={(event) => {
                setReason(event.currentTarget.value);
              }}
            />
          </FormField>
        </div>
      </Panel>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Ask for approval
        </Button>
        <Link to={MOVES_PATH}>Cancel</Link>
      </div>
    </form>
  );
}

/** Asks to move money from one budget to another. */
export default function NewMovePage() {
  const from = usePagedList().value('from');
  const { state, retry } = useLoad(loadMoveForm);
  const canAsk = useCan('funds.moves.request');
  return (
    <FundsScreen title="Move money">
      <PageHeader
        title="Move money"
        description="This changes two budgets once someone else approves it. It moves no money at the bank, and your accounts package needs its own journal."
        breadcrumbs={[
          { label: 'Fund Accounting', to: FUNDS_PATH },
          { label: 'Moves', to: MOVES_PATH },
          { label: 'Move money' },
        ]}
      />
      {canAsk ? (
        <WhenLoaded state={state} label="Loading funds" retry={retry}>
          {(loaded) => <MoveForm {...loaded} from={from} />}
        </WhenLoaded>
      ) : (
        <p className="text-body text-muted">
          You can view moves and not ask for one. Ask an administrator if you need to.
        </p>
      )}
    </FundsScreen>
  );
}
