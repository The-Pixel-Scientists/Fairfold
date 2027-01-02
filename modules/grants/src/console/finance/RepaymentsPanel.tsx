// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money a grantee paid back on an award (issue 207, migration 0304): what
// came back and when, with the funder's own reference for it, and the
// grant's figures net of it. A repayment recorded in error is voided, never
// deleted, so the figures can always be traced. Named in the funder's own
// words.

import {
  asProblem,
  Button,
  Checkbox,
  CurrencyInput,
  DataTable,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  Panel,
  Stats,
  Tag,
  Textarea,
  useCan,
  useSubmit,
  useWording,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { repaymentStatuses } from '../../contracts/index.ts';
import type { Award, Repayment } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { naming, topField } from '../programme/problems.ts';
import { pounds } from './drafts.ts';
import { recordTheRepayment, voidTheRepayment } from './loaders.ts';

const BOXES = [
  'repayment-amount',
  'repayment-received',
  'repayment-reference',
  'repayment-another',
  'repayment-note',
];

const boxFor = (field: string) => {
  switch (topField(field)) {
    case 'receivedOn':
      return 'repayment-received';
    case 'reference':
      return 'repayment-reference';
    case 'another':
      return 'repayment-another';
    case 'note':
      return 'repayment-note';
    default:
      return 'repayment-amount';
  }
};

/** The amount a CurrencyInput holds, or NaN for the server to name. */
function minorOf(value: unknown): number {
  if (typeof value === 'object' && value !== null && 'amountMinor' in value) {
    return Number(value.amountMinor);
  }
  return Number.NaN;
}

export function RepaymentsPanel({
  submissionId,
  award,
  setAward,
}: {
  submissionId: string;
  award: Award;
  setAward: (award: Award) => void;
}) {
  const words = useWording();
  const canChange = useCan('grants.decisions.record');
  const [recording, setRecording] = useState(false);
  const [amount, setAmount] = useState<unknown>(null);
  const [receivedOn, setReceivedOn] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  // The repayment the server asked about, as one like it is recorded already,
  // and whether it is more money. A change to it is a new question.
  const typed = JSON.stringify([minorOf(amount), receivedOn, reference.trim()]);
  const [asked, setAsked] = useState({ about: '', another: false });
  const isAsked = asked.about === typed;
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const form = useSubmit(
    BOXES,
    naming(boxFor, async () => {
      const trimmed = reference.trim();
      try {
        const next = await recordTheRepayment(submissionId, {
          amountMinor: minorOf(amount),
          receivedOn: receivedOn ?? '',
          reference: trimmed === '' ? null : trimmed,
          note,
          ...(isAsked && asked.another ? { another: true } : {}),
        });
        const paidOff = owedMinor - (next.owedMinor ?? 0);
        setAward(next);
        setSaid(
          paidOff > 0
            ? `Repayment recorded. It paid off ${money(paidOff)} of what was owed on this grant, and Payments shows that too.`
            : 'Repayment recorded. The grant figures now count it.',
        );
      } catch (error) {
        if (asProblem(error)?.errors.some(({ field }) => topField(field) === 'another')) {
          setAsked({ about: typed, another: false });
        }
        throw error;
      }
      setRecording(false);
    }),
  );

  const money = (minor: number) => pounds(minor, award.currency);
  const { owedMinor = 0 } = award;

  if (award.awardMinor === null || !award.released) return null;
  if (award.paidMinor === 0 && award.repayments.length === 0) return null;

  async function voidOne(repayment: Repayment) {
    setSaid('');
    setProblem('');
    try {
      setAward(await voidTheRepayment(submissionId, repayment.id));
      setSaid(`Repayment of ${money(repayment.amountMinor)} voided.`);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }

  const columns: readonly Column<Repayment>[] = [
    {
      key: 'received',
      header: 'Received',
      rowHeader: true,
      cell: (row) => formatDate(row.receivedOn),
    },
    { key: 'amount', header: 'Amount', align: 'end', cell: (row) => money(row.amountMinor) },
    {
      key: 'reference',
      header: 'Reference',
      cell: (row) => row.reference ?? <span className="text-muted">None</span>,
    },
    {
      key: 'note',
      header: 'Note',
      cell: (row) =>
        row.note === '' ? (
          <span className="text-muted">None</span>
        ) : (
          <span className="whitespace-pre-line">{row.note}</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => (
        <Tag tone={row.status === 'recorded' ? 'success' : 'neutral'}>
          {repaymentStatuses[row.status]}
        </Tag>
      ),
    },
    ...(canChange
      ? [
          {
            key: 'void',
            header: <span className="sr-only">Actions</span>,
            cell: (row: Repayment) =>
              row.status === 'recorded' ? (
                <Button
                  onClick={() => {
                    void voidOne(row);
                  }}
                >
                  Void
                  <span className="sr-only">
                    {' '}
                    the repayment of {money(row.amountMinor)} received {formatDate(row.receivedOn)}
                  </span>
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  const canTakeMore = award.repaidMinor < award.paidMinor;

  return (
    <Panel title={words('award.repayment')}>
      <div className="flex flex-col gap-4">
        <p className="-mt-2 text-sm text-muted">
          Money the grantee paid back, on the day it arrived. Void one recorded in error and record
          it again.
        </p>
        <Stats
          label="Money paid and paid back"
          items={[
            { label: 'Paid', value: money(award.paidMinor) },
            { label: 'Paid back', value: money(award.repaidMinor) },
            { label: 'Paid, less paid back', value: money(award.paidMinor - award.repaidMinor) },
          ]}
        />
        <SaidNotice>{said}</SaidNotice>
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        <DataTable
          caption="Repayments, the latest first"
          columns={columns}
          rows={award.repayments}
          rowKey={(row) => row.id}
          empty={<p className="text-body text-muted">Nothing has been paid back.</p>}
        />
        {recording ? (
          <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
            <ErrorSummary key={form.attempt} errors={form.errors} />
            {owedMinor > 0 && (
              <p className="text-body text-ink">
                {money(owedMinor)} is recorded in Payments as owed on this grant. What you record
                here pays that off first, so do not record the same money there.
              </p>
            )}
            <FormField
              id="repayment-amount"
              label="Amount paid back"
              hint={`Up to ${money(award.paidMinor - award.repaidMinor)}, what was paid less what has come back.`}
              error={form.errorFor('repayment-amount')}
              className="w-56"
            >
              <CurrencyInput value={amount} onChange={setAmount} currency={award.currency} />
            </FormField>
            <DateInput
              legend="Date the money arrived"
              id="repayment-received"
              error={form.errorFor('repayment-received')}
              value={receivedOn}
              onChange={setReceivedOn}
            />
            <FormField
              id="repayment-reference"
              label="Reference (optional)"
              hint="Your bank or finance system's reference for the money. The ledger export shows it."
              error={form.errorFor('repayment-reference')}
              className="w-full max-w-sm"
            >
              <Input
                value={reference}
                onChange={(event) => {
                  setReference(event.currentTarget.value);
                }}
              />
            </FormField>
            {isAsked && (
              <Checkbox
                id="repayment-another"
                label="This is another repayment, so record it as well"
                checked={asked.another}
                onCheckedChange={(another) => {
                  setAsked({ about: typed, another });
                }}
              />
            )}
            <FormField
              id="repayment-note"
              label="Note (optional)"
              hint="Why the money came back, such as unspent funds returned at the end."
              error={form.errorFor('repayment-note')}
            >
              <Textarea
                rows={3}
                value={note}
                onChange={(event) => {
                  setNote(event.currentTarget.value);
                }}
              />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                onClick={() => {
                  setRecording(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
                Record the repayment
              </Button>
            </div>
          </form>
        ) : (
          canChange &&
          canTakeMore && (
            <div>
              <Button
                onClick={() => {
                  setSaid('');
                  setProblem('');
                  setAmount(null);
                  setReceivedOn(null);
                  setReference('');
                  setNote('');
                  setAsked({ about: '', another: false });
                  setRecording(true);
                }}
              >
                Record a repayment
              </Button>
            </div>
          )
        )}
      </div>
    </Panel>
  );
}
