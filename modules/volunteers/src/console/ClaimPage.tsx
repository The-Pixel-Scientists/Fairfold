// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One expense claim: its lines, who checked it, its approval and the day it
// was paid. Each step shows only to someone who may take it now; the API
// decides.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  Checkbox,
  DataTable,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  SaidNotice,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { ButtonVariant, Column } from '@pixel-scientists/ui';
import {
  AreaField,
  ConfirmDialog,
  FormDialog,
  None,
  TextField,
  count,
  counted,
  money,
  naming,
  topField,
  useParam,
  useStepUp,
} from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  checkExpenseClaim,
  decideExpenseClaim,
  formatDay,
  formatInstantDay,
  getExpenseClaimHistory,
  payExpenseClaim,
  returnExpenseClaim,
  takeBackExpenseClaim,
} from '../contracts/index.ts';
import type { Claim, ClaimItem, Settings } from '../contracts/index.ts';
import { ClaimForm } from './ClaimForm.tsx';
import { loadClaimPage } from './loaders.ts';
import { Gate } from './Page.tsx';
import { CLAIMS_PATH, VOLUNTEERS_PATH } from './paths.ts';
import { nameOf, VolunteerLink } from './PersonName.tsx';
import { ReceiptLink, Receipts } from './Receipts.tsx';
import { claimWarningWords, claimWords } from './words.ts';

interface DialogProps {
  claim: Claim;
  onSaved: (claim: Claim) => void;
  onClose: () => void;
}

function CheckDialog({ claim, onSaved, onClose }: DialogProps) {
  const [seen, setSeen] = useState<ReadonlySet<string>>(
    new Set(claim.lines.filter(({ receiptSeen }) => receiptSeen).map(({ id }) => id)),
  );
  const form = useSubmit([], async () => {
    onSaved(
      await call(checkExpenseClaim, {
        params: { claimId: claim.id },
        body: { receiptsSeen: [...seen] },
      }),
    );
  });
  // What is paid at a rate, such as mileage, comes with no receipt.
  const receipts = claim.lines.filter(({ quantity }) => quantity === null);
  const atRate = claim.lines.filter(({ quantity }) => quantity !== null);
  return (
    <FormDialog
      title="Check this claim"
      description={`${money(claim.totalMinor, claim.currency)} for ${nameOf(claim.person)}. ${receipts.length === 0 ? 'It is all paid at a rate, so there are no receipts to see.' : 'Tick each receipt you have seen.'} Someone else then approves it.`}
      submit="Ask for approval"
      form={form}
      onClose={onClose}
    >
      {claim.receipts.length > 0 && (
        <div className="text-body">
          <p className="font-medium text-ink">Receipts with this claim</p>
          <ul className="mt-1 list-disc pl-5">
            {claim.receipts.map((receipt) => (
              <li key={receipt.id}>
                <ReceiptLink claimId={claim.id} receipt={receipt} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {receipts.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-body font-medium text-ink">Receipts seen</legend>
          {receipts.map((line) => (
            <Checkbox
              key={line.id}
              label={`${line.kind.name}, ${formatDay(line.spentOn)}, ${money(line.amountMinor, claim.currency)}`}
              checked={seen.has(line.id)}
              onCheckedChange={(checked) => {
                const next = new Set(seen);
                if (checked) next.add(line.id);
                else next.delete(line.id);
                setSeen(next);
              }}
            />
          ))}
        </fieldset>
      )}
      {atRate.length > 0 && (
        <div className="text-body">
          <p className="font-medium text-ink">Paid at a rate, with no receipt</p>
          <ul className="mt-1 list-disc pl-5 text-muted">
            {atRate.map(({ id, kind, quantity, spentOn, amountMinor }) => (
              <li key={id}>
                {`${kind.name}, ${formatDay(spentOn)}, ${counted(quantity ?? 0, kind.unit, `${kind.unit}s`)}, ${money(amountMinor, claim.currency)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}

function ReturnDialog({ claim, onSaved, onClose }: DialogProps) {
  const [note, setNote] = useState('');
  const form = useSubmit(
    ['note'],
    naming(topField, async () => {
      onSaved(await call(returnExpenseClaim, { params: { claimId: claim.id }, body: { note } }));
    }),
  );
  return (
    <FormDialog
      title="Send this claim back?"
      description="The volunteer reads your note on the portal, and can change the claim and send it again."
      submit="Send back"
      form={form}
      onClose={onClose}
    >
      <AreaField
        form={form}
        id="note"
        label="What needs changing"
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function PayDialog({ claim, onSaved, onClose }: DialogProps) {
  const today = todayIn(useTenantTimeZone());
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState('');
  const form = useSubmit(
    ['paidOn', 'reference'],
    naming(topField, async () => {
      onSaved(
        await call(payExpenseClaim, {
          params: { claimId: claim.id },
          body: { paidOn, reference },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Record this claim as paid"
      description="Fairfold does not move money. Record the day you paid it, so the volunteer can see."
      submit="Record as paid"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="paidOn"
        type="date"
        label="Day it was paid"
        max={today}
        value={paidOn}
        onChange={setPaidOn}
      />
      <TextField
        form={form}
        id="reference"
        label="Reference (optional)"
        hint="Whatever finds the payment again, such as the bank reference. Not account details."
        value={reference}
        onChange={setReference}
      />
    </FormDialog>
  );
}

const columnsIn = (currency: string): readonly Column<ClaimItem>[] => [
  {
    key: 'kind',
    header: 'For',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-80 min-w-32 wrap-anywhere whitespace-normal">
        {row.kind.name}
        {row.detail !== '' && <span className="block text-sm text-muted">{row.detail}</span>}
      </span>
    ),
  },
  { key: 'day', header: 'Day', cell: (row) => formatDay(row.spentOn) },
  {
    key: 'quantity',
    header: 'How many',
    align: 'end',
    cell: (row) =>
      row.quantity === null ? (
        <None words="Not at a rate" />
      ) : (
        counted(row.quantity, row.kind.unit, `${row.kind.unit}s`)
      ),
  },
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (row) => money(row.amountMinor, currency),
  },
  {
    key: 'receipt',
    header: 'Receipt',
    cell: (row) =>
      row.receiptSeen ? (
        'Seen'
      ) : (
        <None words={row.quantity === null ? 'Not seen' : 'Paid at a rate, so there is none'} />
      ),
  },
];

function History({ claimId, currency }: { claimId: string; currency: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getExpenseClaimHistory, { params: { claimId }, query }),
    [claimId],
  );
  return <RecordHistory load={load} what="this claim" currency={currency} />;
}

type Asking = 'check' | 'return' | 'pay' | 'approve' | 'refuse' | 'take-back';

const next: Partial<Record<Claim['status'], { title: string; words: string }>> = {
  claimed: {
    title: 'Next: check it',
    words: 'Look at the lines and the receipts, then ask for approval or send it back.',
  },
  returned: {
    title: 'With the volunteer',
    words: 'It was sent back. They can change it and send it again on the portal.',
  },
  asked: {
    title: 'Next: approve or refuse it',
    words: 'Someone other than the member who checked it, and other than the volunteer, decides.',
  },
  approved: {
    title: 'Next: pay it',
    words: 'Pay it the way you pay other expenses, then record the day here.',
  },
};

function ClaimView({ initial, settings }: { initial: Claim; settings: Settings }) {
  const check = useCan('volunteers.expenses.check');
  const timeZone = useTenantTimeZone();
  const stepUp = useStepUp();
  const [claim, setClaim] = useState(initial);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [changing, setChanging] = useState(false);
  const [said, setSaid] = useState('');
  const title = `${nameOf(claim.person)}’s expenses`;
  useRecordTitle(title);
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (value: Claim) => {
    setClaim(value);
    setSaid(words);
    setAsking(null);
    setChanging(false);
  };
  const button = (label: string, to: Asking, variant: ButtonVariant = 'secondary') => (
    <Button
      variant={variant}
      onClick={() => {
        setAsking(to);
      }}
    >
      {label}
    </Button>
  );
  const decide = (outcome: 'approve' | 'refuse') => async () => {
    const decided = await stepUp.run(() =>
      call(decideExpenseClaim, { params: { claimId: claim.id }, body: { outcome } }),
    );
    if (decided === null) return;
    saved(outcome === 'approve' ? 'The claim is approved.' : 'The claim is refused.')(decided);
  };
  const { approval } = claim;
  const dialog = { claim, onClose: close };
  const standing = claimWords[claim.status];
  const hint = next[claim.status];
  const early = claim.status === 'claimed' || claim.status === 'returned';
  return (
    <>
      <PageHeader
        title={title}
        eyebrow={<Tag tone={standing.tone}>{standing.label}</Tag>}
        description={`${money(claim.totalMinor, claim.currency)} for ${counted(claim.items, 'item', 'items')}, claimed on ${formatInstantDay(claim.claimedAt, timeZone)}`}
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'Expenses', to: CLAIMS_PATH },
          { label: title },
        ]}
        actions={
          <>
            {check && claim.status === 'claimed' && button('Check claim', 'check', 'primary')}
            {check && early && !changing && (
              <Button
                onClick={() => {
                  setChanging(true);
                }}
              >
                Change claim
              </Button>
            )}
            {check && claim.status === 'claimed' && button('Send back', 'return')}
            {claim.status === 'asked' && approval?.canDecide === true && (
              <>
                {button('Approve claim', 'approve', 'primary')}
                {button('Refuse claim', 'refuse', 'dangerOutline')}
              </>
            )}
            {check &&
              claim.status === 'asked' &&
              approval?.own === true &&
              button('Take back', 'take-back')}
            {check && claim.status === 'approved' && button('Record as paid', 'pay', 'primary')}
          </>
        }
      />
      <SaidNotice>{said}</SaidNotice>
      {hint !== undefined && !changing && (
        <Notice title={hint.title}>
          {hint.words}
          {claim.status === 'returned' && claim.returnNote !== '' && (
            <span className="mt-1 block whitespace-pre-line">{`What they were told: ${claim.returnNote}`}</span>
          )}
        </Notice>
      )}
      {!changing && claim.warnings.length > 0 && (
        <Notice tone="warning" title="Look at these before you go on">
          <ul className="list-disc pl-5">
            {claim.warnings.map(({ kind, line }, index) => (
              <li key={index}>
                {line === null ? claimWarningWords[kind] : `${line}. ${claimWarningWords[kind]}`}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {changing ? (
        <Panel title="Change the claim">
          <ClaimForm
            claim={claim}
            settings={settings}
            onSaved={saved('The claim is changed.')}
            onCancel={() => {
              setChanging(false);
            }}
          />
        </Panel>
      ) : (
        <Panel title="What it is for">
          <DataTable
            caption="Items claimed"
            captionHidden
            columns={columnsIn(claim.currency)}
            rows={claim.lines}
            rowKey={(row) => row.id}
          />
          {claim.note !== '' && (
            <p className="mt-4 max-w-prose whitespace-pre-line text-ink">{claim.note}</p>
          )}
        </Panel>
      )}
      {claim.before !== null && (
        <Panel title="What it said before it was sent back">
          <div className="flex max-w-prose flex-col gap-2 text-ink">
            {claim.before.lines.length === 0 ? (
              <p>The items are as they were.</p>
            ) : (
              <ul className="list-disc pl-5">
                {claim.before.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            )}
            {claim.before.returnNote !== '' && (
              <p className="whitespace-pre-line">{`Why it was sent back: ${claim.before.returnNote}`}</p>
            )}
            <p className="text-sm text-muted">
              {`Changed on ${formatInstantDay(claim.before.changedAt, timeZone)}`}
            </p>
          </div>
        </Panel>
      )}
      <Receipts
        claim={claim}
        onChange={(receipts, words) => {
          setClaim({ ...claim, receipts });
          setSaid(words);
        }}
      />
      <Panel title="Where it stands">
        <SummaryList
          items={[
            {
              term: 'Volunteer',
              value: <VolunteerLink volunteerId={claim.volunteerId} person={claim.person} />,
            },
            { term: 'Total', value: money(claim.totalMinor, claim.currency) },
            {
              term: 'Checked by',
              value:
                approval === null
                  ? 'Not checked yet'
                  : `${approval.askedBy ?? 'Someone no longer here'}, ${formatInstantDay(approval.askedAt, timeZone)}`,
            },
            ...(approval === null
              ? []
              : [
                  {
                    term: 'Approvals',
                    value: `${count(approval.approvals)} of ${count(approval.requiredApprovals)}`,
                  },
                ]),
            {
              term: 'Paid',
              value:
                claim.paidOn === null
                  ? 'Not paid'
                  : `${formatDay(claim.paidOn)}${claim.paidReference === '' ? '' : `, ${claim.paidReference}`}`,
            },
          ]}
        />
      </Panel>
      <History key={claim.updatedAt} claimId={claim.id} currency={claim.currency} />
      {asking === 'check' && (
        <CheckDialog {...dialog} onSaved={saved('Checked. Someone else can approve it now.')} />
      )}
      {asking === 'return' && (
        <ReturnDialog {...dialog} onSaved={saved('The claim is sent back.')} />
      )}
      {asking === 'pay' && (
        <PayDialog {...dialog} onSaved={saved('The claim is recorded as paid.')} />
      )}
      {(asking === 'approve' || asking === 'refuse') && (
        <ConfirmDialog
          title={asking === 'approve' ? 'Approve this claim?' : 'Refuse this claim?'}
          description={
            asking === 'approve'
              ? `${money(claim.totalMinor, claim.currency)} can then be paid to ${nameOf(claim.person)}. Your decision is recorded under your name.`
              : 'It ends here, and the volunteer sees that it was refused. To have it changed instead, ask whoever checked it to take it back and send it to the volunteer.'
          }
          submit={asking === 'approve' ? 'Approve claim' : 'Refuse claim'}
          tone={asking === 'approve' ? 'primary' : 'danger'}
          onClose={close}
          paused={stepUp.asking}
          action={decide(asking)}
        />
      )}
      {asking === 'take-back' && (
        <ConfirmDialog
          title="Take back your request for approval?"
          description="The claim goes back to be checked, so it can be changed or sent back."
          submit="Take back"
          onClose={close}
          action={async () => {
            saved('It is back to be checked.')(
              await call(takeBackExpenseClaim, { params: { claimId: claim.id } }),
            );
          }}
        />
      )}
      {stepUp.dialog}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadClaimPage, useParam('claimId'));
  return (
    <WhenLoaded state={state} label="Loading the claim" retry={retry}>
      {({ claim, settings }) => <ClaimView key={claim.id} initial={claim} settings={settings} />}
    </WhenLoaded>
  );
}

export default function ClaimPage() {
  return (
    <Gate permission="volunteers.records.read" title="Expense claim">
      <Loaded />
    </Gate>
  );
}
