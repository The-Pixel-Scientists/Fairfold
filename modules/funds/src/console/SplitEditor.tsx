// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses the funds an award, or one payment of it, draws on. What the
// limits on each fund say is checked as amounts are filled in, and a
// warning asks for a reason and never stops anyone.

import { Button, CurrencyInput, FormField, Notice, Select, Textarea } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { MAX_SPLIT, useWarningLabels } from '../contracts/index.ts';
import type { FundRow, UseCheck, UseInput, UseShare } from '../contracts/index.ts';
import { minorOf } from './BudgetDialog.tsx';
import { checkAward } from './loaders.ts';
import { Free } from './parts.tsx';
import { money } from './words.ts';

export interface SplitRow {
  key: number;
  fundId: string;
  amount: unknown;
}

export interface Split {
  rows: readonly SplitRow[];
  setRows: (rows: readonly SplitRow[]) => void;
  reason: string;
  setReason: (reason: string) => void;
  /** What to send. A row with no fund is left out; an amount that cannot be read is sent as nothing, which is refused beside it. */
  body: UseInput;
}

const emptyRow = (key: number): SplitRow => ({ key, fundId: '', amount: null });

export function useSplit(saved: readonly UseShare[], currency: string): Split {
  const [rows, setRows] = useState<readonly SplitRow[]>(() =>
    saved.length === 0
      ? [emptyRow(0)]
      : saved.map((share, index) => ({
          key: index,
          fundId: share.fundId,
          amount: { amountMinor: share.amountMinor, currency },
        })),
  );
  const [reason, setReason] = useState(saved.find((share) => share.reason !== '')?.reason ?? '');
  return {
    rows,
    setRows,
    reason,
    setReason,
    body: {
      funds: rows
        .filter((row) => row.fundId !== '')
        .map((row) => ({ fundId: row.fundId, amountMinor: minorOf(row.amount) ?? 0 })),
      reason,
    },
  };
}

/**
 * The checks on a whole split, a moment after it or `checkAgain` last
 * changed. None are made while an amount is missing.
 */
function useChecks(awardId: string | null, body: UseInput, checkAgain: number): UseCheck['funds'] {
  const [checks, setChecks] = useState<{ key: string; funds: UseCheck['funds'] }>({
    key: '',
    funds: [],
  });
  const whole =
    awardId !== null && body.funds.length > 0 && body.funds.every((fund) => fund.amountMinor > 0);
  const key = whole ? JSON.stringify(body.funds) : '';
  useEffect(() => {
    if (key === '' || awardId === null) return;
    let current = true;
    const timer = setTimeout(() => {
      checkAward(awardId, { funds: JSON.parse(key) as UseInput['funds'], reason: '' }).then(
        ({ funds }) => {
          if (current) setChecks({ key, funds });
        },
        // Saving makes the same checks and says what is wrong, so a check that fails is let go.
        () => undefined,
      );
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [awardId, key, checkAgain]);
  return checks.key === key ? checks.funds : [];
}

export function SplitEditor({
  split,
  funds,
  currency,
  totalMinor,
  awardId,
  checkAgain = 0,
  errorFor,
  warned = false,
  prefix = '',
}: {
  split: Split;
  /** The open funds in the award's currency, and any it already draws on. */
  funds: readonly Pick<FundRow, 'id' | 'name' | 'type' | 'figures' | 'currency'>[];
  currency: string;
  /** What the funds should add up to. */
  totalMinor: number;
  /** The award to check against, or null where the checks are made only on saving. */
  awardId: string | null;
  /** Counts the changes to what the checks read besides the split, such as what a donor said. */
  checkAgain?: number;
  errorFor: (field: string) => string | undefined;
  /** Whether the server has asked for a reason. */
  warned?: boolean;
  /** Goes before each field's id, where two of these are on a page at once. */
  prefix?: string;
}) {
  const { rows, setRows } = split;
  const checks = useChecks(awardId, split.body, checkAgain);
  const warnings = checks.filter((check) => check.warnings.length > 0);
  const chosen = rows.reduce((sum, row) => sum + (minorOf(row.amount) ?? 0), 0);
  const left = totalMinor - chosen;
  const change = (key: number, edit: Partial<SplitRow>) => {
    setRows(rows.map((row) => (row.key === key ? { ...row, ...edit } : row)));
  };
  const name = (fundId: string) => funds.find((fund) => fund.id === fundId)?.name ?? 'This fund';
  // The server names a fund by its place among those sent.
  const sent = rows.filter((row) => row.fundId !== '').map((row) => row.key);
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const at = sent.indexOf(row.key);
          const field = (name: string) =>
            at === -1
              ? `${prefix}row-${String(row.key)}.${name}`
              : `${prefix}funds.${String(at)}.${name}`;
          const fund = funds.find((each) => each.id === row.fundId);
          const which = rows.length > 1 ? ` ${String(index + 1)}` : '';
          return (
            <li
              key={row.key}
              className="flex flex-wrap items-start gap-3 rounded-lg border border-divider p-3"
            >
              <FormField
                id={field('fundId')}
                label={`Fund${which}`}
                className="w-80 max-w-full"
                error={errorFor(field('fundId'))}
              >
                <Select
                  value={row.fundId}
                  onChange={(event) => {
                    const fundId = event.currentTarget.value;
                    change(row.key, {
                      fundId,
                      // The first choice for a row starts at what is left, which is what most awards want.
                      ...(minorOf(row.amount) === null && fundId !== '' && left > 0
                        ? { amount: { amountMinor: left, currency } }
                        : {}),
                    });
                  }}
                >
                  <option value="">Choose a fund</option>
                  {funds
                    .filter(
                      (each) =>
                        each.id === row.fundId || !rows.some((other) => other.fundId === each.id),
                    )
                    .map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name} ({each.type.label})
                      </option>
                    ))}
                </Select>
              </FormField>
              <FormField
                id={field('amountMinor')}
                label={`Amount${which}`}
                className="w-56 max-w-full"
                error={errorFor(field('amountMinor'))}
              >
                <CurrencyInput
                  key={row.fundId}
                  value={row.amount}
                  currency={currency}
                  onChange={(amount) => {
                    change(row.key, { amount });
                  }}
                />
              </FormField>
              <div className="flex min-w-40 flex-1 flex-wrap items-center justify-between gap-2 self-end pb-2 text-sm text-muted">
                <span>
                  {fund !== undefined && (
                    <>
                      Free this period: <Free figures={fund.figures} currency={fund.currency} />
                    </>
                  )}
                </span>
                {(rows.length > 1 || row.fundId !== '') && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      const kept = rows.filter((other) => other.key !== row.key);
                      setRows(kept.length === 0 ? [emptyRow(row.key + 1)] : kept);
                    }}
                  >
                    Take away
                    <span className="sr-only">
                      {row.fundId === '' ? ` row ${String(index + 1)}` : ` ${name(row.fundId)}`}
                    </span>
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {rows.length < MAX_SPLIT ? (
          <Button
            onClick={() => {
              setRows([...rows, emptyRow(Math.max(...rows.map((row) => row.key)) + 1)]);
            }}
          >
            Add another fund
          </Button>
        ) : (
          <span />
        )}
        <p role="status" className="text-body text-ink">
          {left === 0
            ? `The funds add up to ${money(totalMinor, currency)}.`
            : left > 0
              ? `${money(left, currency)} of ${money(totalMinor, currency)} has no fund.`
              : `The funds are ${money(-left, currency)} more than ${money(totalMinor, currency)}.`}
        </p>
      </div>
      {warnings.length > 0 && (
        <Notice tone="warning" title="Check these before you save">
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {warnings.map((check) => (
              <li key={check.fundId}>
                <span className="font-semibold">{name(check.fundId)}:</span>{' '}
                {check.warnings.map((warning) => useWarningLabels[warning]).join(' ')}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {(warnings.length > 0 || warned || split.reason !== '') && (
        <FormField
          id={`${prefix}reason`}
          label="Why you are going ahead"
          hint="It stays on the record beside the warning."
          error={errorFor(`${prefix}reason`)}
        >
          <Textarea
            rows={3}
            value={split.reason}
            onChange={(event) => {
              split.setReason(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
    </div>
  );
}
