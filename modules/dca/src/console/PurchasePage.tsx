// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  ApprovalDecisionDialog,
  Button,
  ConfirmButton,
  DataTable,
  DateField,
  formatTime,
  FormDialog,
  Link,
  LinkButton,
  LongText,
  minorOf,
  None,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  PartyField,
  RecordHistory,
  refuse,
  SummaryList,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useStepUp,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column, FoundParty } from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  dcaMessages,
  purchaseApprovalStatusLabels,
  purchaseStateLabels,
  purchaseWarningLabels,
} from '../contracts/index.ts';
import type { Purchase, PurchaseApproval, PurchaseWarning, Quote } from '../contracts/index.ts';
import { DocumentsPanel } from './DocumentsPanel.tsx';
import {
  addQuote,
  approvePurchase,
  askApproval,
  cancelPurchase,
  loadPurchase,
  loadPurchaseHistory,
  rejectPurchase,
  removeQuote,
  withdrawPurchase,
} from './loaders.ts';
import { ActivitiesScreen, useParam } from './parts.tsx';
import {
  ACTIVITIES_PATH,
  BUYING_PATH,
  changePurchasePath,
  contractPath,
  NEW_CONTRACT_PATH,
  projectPath,
} from './paths.ts';
import { ruleWords } from './PurchaseFormPage.tsx';
import { approvalTones, count, formatDate, money, purchaseTones } from './words.ts';

interface DialogProps {
  purchase: Purchase;
  onClose: () => void;
  onSaved: (purchase: Purchase) => void;
}

function Warnings({ warnings }: { warnings: readonly PurchaseWarning[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5">
      {warnings.map((warning) => (
        <li key={warning}>{purchaseWarningLabels[warning]}</li>
      ))}
    </ul>
  );
}

function QuoteDialog({ purchase, onClose, onSaved }: DialogProps) {
  const today = useTenantToday();
  const [supplier, setSupplier] = useState<FoundParty | null>(null);
  const [amount, setAmount] = useState<unknown>(null);
  const [receivedOn, setReceivedOn] = useState<string | null>(today);
  const [validUntil, setValidUntil] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const form = useSubmit(
    ['supplierId', 'amountMinor', 'receivedOn', 'validUntil', 'note'],
    async () => {
      if (supplier === null) refuse('supplierId', dcaMessages.supplier);
      onSaved(
        await addQuote(purchase.id, {
          supplierId: supplier.id,
          amountMinor: minorOf(amount) ?? refuse('amountMinor', dcaMessages.amount),
          receivedOn: receivedOn ?? '',
          validUntil,
          note,
        }),
      );
    },
  );
  return (
    <FormDialog title="Record a quote" submit="Record quote" form={form} onClose={onClose}>
      <PartyField
        id="supplierId"
        label="Supplier"
        hint="Search the shared record. Add them there first if they are new to you."
        party={supplier}
        onChange={setSupplier}
        error={form.errorFor('supplierId')}
      />
      <AmountField
        form={form}
        id="amountMinor"
        label="Amount"
        hint="In all, with any tax you cannot reclaim."
        value={amount}
        onChange={setAmount}
        currency={purchase.currency}
      />
      <DateField
        form={form}
        id="receivedOn"
        label="Came in on"
        value={receivedOn}
        onChange={setReceivedOn}
      />
      <DateField
        form={form}
        id="validUntil"
        label="Last day it holds"
        optional
        value={validUntil}
        onChange={setValidUntil}
      />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function AskDialog({ purchase, quote, onClose, onSaved }: DialogProps & { quote: Quote }) {
  const [reason, setReason] = useState('');
  const form = useSubmit(['reason'], async () => {
    onSaved(await askApproval(purchase.id, { quoteId: quote.id, reason }));
  });
  return (
    <FormDialog
      title={`Put ${quote.supplier.name} forward`}
      description={`At ${money(quote.amountMinor, purchase.currency)}. Someone else approves it, and reads this first.`}
      submit="Ask for approval"
      form={form}
      onClose={onClose}
    >
      {quote.warnings.length > 0 && (
        <Notice tone="warning" title="The approver will see this">
          <Warnings warnings={quote.warnings} />
        </Notice>
      )}
      <TextField
        form={form}
        id="reason"
        label="Why this supplier"
        rows={4}
        value={reason}
        onChange={setReason}
      />
    </FormDialog>
  );
}

function CancelDialog({ purchase, onClose, onSaved }: DialogProps) {
  const [reason, setReason] = useState('');
  const form = useSubmit(['reason'], async () => {
    onSaved(await cancelPurchase(purchase.id, reason));
  });
  return (
    <FormDialog
      title="Cancel this purchase"
      description="It stays on the record with its quotes, and cannot be opened again."
      submit="Cancel purchase"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="reason"
        label="Why it is no longer wanted"
        rows={3}
        value={reason}
        onChange={setReason}
      />
    </FormDialog>
  );
}

/** What to do next, in a sentence. */
function nextStep(purchase: Purchase): string | null {
  switch (purchase.state) {
    case 'quoting':
      return `Record ${count(
        Math.max(1, purchase.quotesWanted - purchase.quotes),
        'more quote',
      )}, then choose a supplier. You can go ahead with fewer if you say why.`;
    case 'ready':
      return purchase.rule.approval
        ? 'Put a supplier forward for approval.'
        : 'Your buying rules need no approval at this amount. Record the contract with the supplier you choose.';
    case 'waiting':
      return 'Someone other than whoever asked has to approve the supplier.';
    case 'approved':
      return 'Record the contract, so the project counts what it owes.';
    case 'contracted':
    case 'cancelled':
      return null;
  }
}

function Quotes({
  purchase,
  editable,
  onAsk,
  onSaved,
}: {
  purchase: Purchase;
  editable: boolean;
  onAsk: (quote: Quote) => void;
  onSaved: (purchase: Purchase, said: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const lowest = Math.min(...purchase.quoteList.map((quote) => quote.amountMinor));
  // One put forward stays on the record, whatever was decided.
  const asked = new Set(purchase.approvals.map((approval) => approval.quoteId));
  const columns: readonly Column<Quote>[] = [
    {
      key: 'supplier',
      header: 'Supplier',
      rowHeader: true,
      cell: (quote) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {quote.supplier.name}{' '}
          {purchase.quoteList.length > 1 && quote.amountMinor === lowest && (
            <Tag tone="success">Lowest</Tag>
          )}
          {quote.note !== '' && (
            <span className="block text-sm font-normal text-muted">{quote.note}</span>
          )}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (quote) => money(quote.amountMinor, purchase.currency),
    },
    { key: 'received', header: 'Came in', cell: (quote) => formatDate(quote.receivedOn) },
    {
      key: 'until',
      header: 'Holds until',
      cell: (quote) =>
        quote.validUntil === null ? (
          <None words="No last day" />
        ) : (
          <>
            {formatDate(quote.validUntil)}{' '}
            {quote.warnings.includes('expired') && <Tag tone="warning">Passed</Tag>}
          </>
        ),
    },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (quote: Quote) => (
              <span className="flex flex-wrap gap-1">
                {(purchase.rule.approval || quote.warnings.includes('supplier_total')) && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      onAsk(quote);
                    }}
                  >
                    Put forward<span className="sr-only"> {quote.supplier.name}</span>
                  </Button>
                )}
                {!purchase.rule.approval && (
                  <Link to={newContract(purchase, quote)}>
                    Record contract<span className="sr-only"> with {quote.supplier.name}</span>
                  </Link>
                )}
                {!asked.has(quote.id) && (
                  <ConfirmButton
                    label="Take out"
                    about={quote.supplier.name}
                    title="Take out this quote?"
                    detail={`The quote from ${quote.supplier.name} is deleted. The history keeps a note that it was here.`}
                    submit="Take out quote"
                    action={() => removeQuote(purchase.id, quote.id)}
                    onDone={(saved) => {
                      onSaved(saved, `Quote from ${quote.supplier.name} taken out.`);
                    }}
                  />
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Quotes"
      actions={
        editable && (
          <Button
            onClick={() => {
              setAdding(true);
            }}
          >
            Record a quote
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        {count(purchase.quotes, 'quote')} of {String(purchase.quotesWanted)} your buying rules ask
        for at this amount.
      </p>
      <DataTable
        caption="Quotes from suppliers"
        captionHidden
        columns={columns}
        rows={purchase.quoteList}
        rowKey={(quote) => quote.id}
        empty={<Nothing>No quotes yet.</Nothing>}
      />
      {adding && (
        <QuoteDialog
          purchase={purchase}
          onClose={() => {
            setAdding(false);
          }}
          onSaved={(saved) => {
            setAdding(false);
            onSaved(saved, 'Quote recorded.');
          }}
        />
      )}
    </Panel>
  );
}

const newContract = (purchase: Purchase, quote?: Quote): string =>
  `${NEW_CONTRACT_PATH}?purchase=${purchase.id}${quote === undefined ? '' : `&quote=${quote.id}`}`;

const approvalColumns = (purchase: Purchase): readonly Column<PurchaseApproval>[] => [
  {
    key: 'asked',
    header: 'Asked',
    cell: (row) => (
      <>
        {formatTime(row.createdAt)}
        <span className="block text-sm text-muted">
          {row.requestedBy ?? 'Someone who has left'}
        </span>
      </>
    ),
  },
  {
    key: 'supplier',
    header: 'Supplier',
    rowHeader: true,
    cell: (row) => (
      <span className="block min-w-56 wrap-anywhere whitespace-normal">
        {row.supplier.name}, {money(row.amountMinor, purchase.currency)}
        <span className="block text-sm font-normal text-muted">{row.reason}</span>
        {row.warnings.length > 0 && (
          <span className="block text-sm font-normal text-muted">
            <Tag tone="warning">Warning</Tag>{' '}
            {row.warnings.map((warning) => purchaseWarningLabels[warning]).join(' ')}
          </span>
        )}
      </span>
    ),
  },
  {
    key: 'state',
    header: 'State',
    cell: (row) => (
      <>
        <Tag tone={approvalTones[row.status]}>{purchaseApprovalStatusLabels[row.status]}</Tag>
        {row.settledAt !== null && (
          <span className="block text-sm text-muted">
            {formatTime(row.settledAt)}
            {row.settledBy === null ? '' : ` by ${row.settledBy}`}
          </span>
        )}
      </>
    ),
  },
];

function PurchaseRecord({ loaded }: { loaded: Purchase }) {
  const [purchase, setPurchase] = useState(loaded);
  const [asking, setAsking] = useState<Quote | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const stepUp = useStepUp();
  const action = useAction(stepUp);
  const canBuy = useCan('dca.buying.manage');
  useRecordTitle(purchase.title);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadPurchaseHistory(purchase.id, query),
    [purchase.id],
  );
  const { state } = purchase;
  const editable = canBuy && !purchase.project.closed && (state === 'quoting' || state === 'ready');
  const waiting = purchase.approvals.find((approval) => approval.status === 'requested');
  const next = nextStep(purchase);
  const saved = (now: Purchase, said: string) => {
    setPurchase(now);
    action.say(said);
  };
  return (
    <>
      <PageHeader
        title={purchase.title}
        eyebrow={<Tag tone={purchaseTones[state]}>{purchaseStateLabels[state]}</Tag>}
        breadcrumbs={[
          { label: 'Activities', to: ACTIVITIES_PATH },
          { label: 'Buying', to: BUYING_PATH },
          { label: purchase.title },
        ]}
        actions={
          <>
            {canBuy &&
              !purchase.project.closed &&
              ['quoting', 'ready', 'approved'].includes(state) && (
                <Button
                  variant="dangerOutline"
                  onClick={() => {
                    setCancelling(true);
                  }}
                >
                  Cancel purchase
                </Button>
              )}
            {editable && (
              <LinkButton to={changePurchasePath(purchase.id)}>Change purchase</LinkButton>
            )}
            {canBuy && state === 'approved' && (
              <LinkButton to={newContract(purchase)} variant="primary">
                Record the contract
              </LinkButton>
            )}
            {waiting?.canWithdraw === true && (
              // Once withdrawn nobody can approve it: a supplier has to be put forward again.
              <ConfirmButton
                label="Withdraw from approval"
                title="Withdraw this purchase from approval?"
                detail="Nobody will be asked to approve the supplier. To go ahead after all, you would have to put a supplier forward again."
                submit="Withdraw from approval"
                action={() => withdrawPurchase(purchase.id, waiting.id)}
                stepUp={stepUp}
                onDone={(settled) => {
                  setPurchase(settled);
                  action.say('Withdrawn. You can put a supplier forward again.');
                }}
              />
            )}
            {waiting?.canDecide === true && (
              <>
                <Button
                  onClick={() => {
                    setDeciding('reject');
                  }}
                >
                  Reject supplier
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setDeciding('approve');
                  }}
                >
                  Approve supplier
                </Button>
              </>
            )}
          </>
        }
      />
      {action.said}
      {state === 'cancelled' && (
        <Notice tone="info" title="This purchase was cancelled">
          {purchase.cancelReason}
        </Notice>
      )}
      {waiting !== undefined && (
        <Notice
          tone={waiting.warnings.length > 0 ? 'warning' : 'info'}
          title={`${waiting.supplier.name} is put forward at ${money(waiting.amountMinor, purchase.currency)}`}
        >
          <div className="flex flex-col gap-2">
            <p>
              {waiting.requestedBy ?? 'Someone who has left'} gave this reason: {waiting.reason}
            </p>
            {waiting.warnings.length > 0 && <Warnings warnings={waiting.warnings} />}
          </div>
        </Notice>
      )}
      {next !== null && <p className="text-body text-ink">{next}</p>}
      <Panel title="The purchase">
        <SummaryList
          items={[
            {
              term: 'Project',
              value: (
                <>
                  <Link to={projectPath(purchase.project.id)}>{purchase.project.name}</Link>
                  {purchase.project.closed && ' (closed)'}
                </>
              ),
            },
            { term: 'Cost category', value: purchase.category.label },
            {
              term: 'Expected to cost',
              value: money(purchase.estimateMinor, purchase.currency),
            },
            {
              term: 'Needed by',
              value: purchase.neededBy === null ? 'No date' : formatDate(purchase.neededBy),
            },
            {
              term: 'Your buying rule',
              value: (
                <>
                  {ruleWords(purchase.rule)}
                  {purchase.rule.note !== '' && (
                    <span className="block text-sm text-muted">{purchase.rule.note}</span>
                  )}
                </>
              ),
            },
            ...(purchase.contract === null
              ? []
              : [
                  {
                    term: 'Contract',
                    value: (
                      <Link to={contractPath(purchase.contract.id)}>
                        {purchase.contract.reference}
                      </Link>
                    ),
                  },
                ]),
            {
              term: 'What it has to do',
              value: purchase.need === '' ? 'Not described' : <LongText>{purchase.need}</LongText>,
            },
          ]}
        />
      </Panel>
      <Quotes purchase={purchase} editable={editable} onAsk={setAsking} onSaved={saved} />
      {purchase.approvals.length > 0 && (
        <Panel title="Approval">
          <DataTable
            caption="Each time a supplier was put forward, latest first"
            captionHidden
            columns={approvalColumns(purchase)}
            rows={purchase.approvals}
            rowKey={(row) => row.id}
          />
        </Panel>
      )}
      <DocumentsPanel
        place={{ projectId: purchase.project.id, purchaseId: purchase.id }}
        documents={purchase.documents}
        editable={!purchase.project.closed}
      />
      <RecordHistory load={loadHistory} what="this purchase" currency={purchase.currency} />
      {asking !== null && (
        <AskDialog
          purchase={purchase}
          quote={asking}
          onClose={() => {
            setAsking(null);
          }}
          onSaved={(now) => {
            setAsking(null);
            saved(now, 'Sent for approval.');
          }}
        />
      )}
      {cancelling && (
        <CancelDialog
          purchase={purchase}
          onClose={() => {
            setCancelling(false);
          }}
          onSaved={(now) => {
            setCancelling(false);
            saved(now, 'Purchase cancelled.');
          }}
        />
      )}
      {deciding !== null && waiting !== undefined && (
        <ApprovalDecisionDialog
          kind={deciding}
          submit={deciding === 'approve' ? 'Approve supplier' : 'Reject supplier'}
          about={`${waiting.supplier.name}, for ${money(waiting.amountMinor, purchase.currency)}.`}
          paused={stepUp.asking}
          onClose={() => {
            setDeciding(null);
          }}
          onDecide={async (decision) => {
            const settled = await stepUp.run(() =>
              decision.kind === 'reject'
                ? rejectPurchase(purchase.id, waiting.id, { reasonCode: decision.reasonCode })
                : approvePurchase(purchase.id, waiting.id),
            );
            if (settled === null) return false;
            setDeciding(null);
            saved(
              settled,
              decision.kind === 'reject'
                ? 'Supplier rejected. Another can be put forward.'
                : settled.state === 'approved'
                  ? 'Supplier approved. The contract can be recorded now.'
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

/** One purchase: what is needed, the quotes, and the decision on a supplier. */
export default function PurchasePage() {
  const purchaseId = useParam('purchaseId');
  const { state, retry } = useLoad(loadPurchase, purchaseId);
  return (
    <ActivitiesScreen title="Purchase">
      <WhenLoaded state={state} label="Loading this purchase" retry={retry}>
        {(purchase) => <PurchaseRecord key={purchase.id} loaded={purchase} />}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
