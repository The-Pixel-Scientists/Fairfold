// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Button,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  Link,
  LinkButton,
  LongText,
  Meter,
  minorOf,
  Nothing,
  Notice,
  orNull,
  PageHeader,
  Panel,
  RecordHistory,
  refuse,
  Stats,
  SummaryList,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  contractPaymentStateLabels,
  contractStateLabels,
  contractWarningLabels,
  dcaMessages,
} from '../contracts/index.ts';
import type { Contract, ContractPayment } from '../contracts/index.ts';
import { DocumentsPanel } from './DocumentsPanel.tsx';
import {
  askPayment,
  endContract,
  loadContract,
  loadContractHistory,
  recallPayment,
  recordPaid,
  removePayment,
  savePayment,
} from './loaders.ts';
import { ActivitiesScreen, useParam } from './parts.tsx';
import {
  ACTIVITIES_PATH,
  changeContractPath,
  CONTRACTS_PATH,
  projectPath,
  purchasePath,
} from './paths.ts';
import { contractTones, count, formatDate, money, paymentTones } from './words.ts';

interface DialogProps {
  contract: Contract;
  onClose: () => void;
  onSaved: (contract: Contract) => void;
}

function PaymentDialog({
  contract,
  payment,
  onClose,
  onSaved,
}: DialogProps & { payment: ContractPayment | null }) {
  const { currency } = contract;
  const [description, setDescription] = useState(payment?.description ?? '');
  const [dueOn, setDueOn] = useState(payment?.dueOn ?? null);
  const [amount, setAmount] = useState<unknown>(
    amountOf(payment?.amountMinor ?? (contract.unplannedMinor || null), currency),
  );
  const opened = useOpened(payment);
  const form = useSubmit(['amountMinor', 'dueOn', 'description'], async () => {
    onSaved(
      await opened((options) =>
        savePayment(
          contract.id,
          payment?.id ?? null,
          {
            description,
            dueOn: dueOn ?? '',
            amountMinor: minorOf(amount) ?? refuse('amountMinor', dcaMessages.amount),
          },
          options,
        ),
      ),
    );
  });
  return (
    <FormDialog
      title={payment === null ? 'Plan a payment' : 'Change a payment'}
      submit={payment === null ? 'Add payment' : 'Save payment'}
      form={form}
      onClose={onClose}
    >
      <AmountField
        form={form}
        id="amountMinor"
        label="Amount"
        hint={`${money(contract.unplannedMinor, currency)} of the contract is in no payment yet.`}
        value={amount}
        onChange={setAmount}
        currency={currency}
      />
      <DateField form={form} id="dueOn" label="Due on" value={dueOn} onChange={setDueOn} />
      <TextField
        form={form}
        id="description"
        label="What for"
        optional
        value={description}
        onChange={setDescription}
      />
    </FormDialog>
  );
}

function PaidDialog({
  contract,
  payment,
  onClose,
  onSaved,
}: DialogProps & { payment: ContractPayment }) {
  const today = useTenantToday();
  const [paidOn, setPaidOn] = useState<string | null>(today);
  const [reference, setReference] = useState('');
  const form = useSubmit(['paidOn', 'reference'], async () => {
    onSaved(
      await recordPaid(contract.id, payment.id, {
        paidOn: paidOn ?? '',
        reference: orNull(reference),
      }),
    );
  });
  return (
    <FormDialog
      title="Record that it was paid"
      description={`${money(payment.amountMinor, contract.currency)}, due on ${formatDate(payment.dueOn)}. This records it and moves no money.`}
      submit="Record payment"
      form={form}
      onClose={onClose}
    >
      <DateField form={form} id="paidOn" label="Paid on" value={paidOn} onChange={setPaidOn} />
      <TextField
        form={form}
        id="reference"
        label="Reference in your accounts"
        optional
        className="max-w-64"
        value={reference}
        onChange={setReference}
      />
    </FormDialog>
  );
}

function EndDialog({ contract, onClose, onSaved }: DialogProps) {
  const today = useTenantToday();
  const [endedOn, setEndedOn] = useState<string | null>(
    contract.endsOn !== null && contract.endsOn < today ? contract.endsOn : today,
  );
  const [note, setNote] = useState('');
  const form = useSubmit(['endedOn', 'note'], async () => {
    onSaved(await endContract(contract.id, { endedOn: endedOn ?? '', note }));
  });
  return (
    <FormDialog
      title="Record that this contract ended"
      description="Nothing about it changes after this. What was planned and never paid stops counting as owed."
      submit="End contract"
      form={form}
      onClose={onClose}
    >
      <DateField form={form} id="endedOn" label="Ended on" value={endedOn} onChange={setEndedOn} />
      <TextField
        form={form}
        id="note"
        label="How it went"
        optional
        hint="Useful to whoever next thinks of this supplier."
        rows={4}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function Payments({
  contract,
  editable,
  onSaved,
}: {
  contract: Contract;
  editable: boolean;
  onSaved: (contract: Contract, said: string) => void;
}) {
  const [open, setOpen] = useState<ContractPayment | 'new' | null>(null);
  const [paying, setPaying] = useState<ContractPayment | null>(null);
  const { currency } = contract;
  const about = (payment: ContractPayment) =>
    `${money(payment.amountMinor, currency)} due on ${formatDate(payment.dueOn)}`;
  const columns: readonly Column<ContractPayment>[] = [
    {
      key: 'due',
      header: 'Due',
      rowHeader: true,
      cell: (payment) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {formatDate(payment.dueOn)} {payment.late && <Tag tone="danger">Late</Tag>}
          {payment.description !== '' && (
            <span className="block text-sm font-normal text-muted">{payment.description}</span>
          )}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (payment) => money(payment.amountMinor, currency),
    },
    {
      key: 'state',
      header: 'State',
      cell: (payment) => (
        <>
          <Tag tone={paymentTones[payment.state]}>{contractPaymentStateLabels[payment.state]}</Tag>
          {payment.paidOn !== null && (
            <span className="block text-sm text-muted">
              {[formatDate(payment.paidOn), payment.reference].filter(Boolean).join(', ')}
            </span>
          )}
          {payment.cameBackOn !== null && (
            <span className="block text-sm text-muted">
              An earlier payment came back on {formatDate(payment.cameBackOn)}
            </span>
          )}
        </>
      ),
    },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (payment: ContractPayment) => (
              <span className="flex gap-1">
                {payment.state === 'planned' && (
                  <>
                    {contract.viaPayments && (
                      <ConfirmButton
                        label="Ask Payments"
                        about={`to pay ${about(payment)}`}
                        title="Ask Payments to pay this?"
                        detail={`${about(payment)}, to ${contract.supplier.name}. It waits there for a payment run, which two people approve.`}
                        submit="Ask Payments"
                        tone="primary"
                        action={() => askPayment(contract.id, payment.id)}
                        onDone={(saved) => {
                          onSaved(saved, 'Sent to Payments.');
                        }}
                      />
                    )}
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setPaying(payment);
                      }}
                    >
                      Record as paid<span className="sr-only">: {about(payment)}</span>
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen(payment);
                      }}
                    >
                      Change<span className="sr-only"> {about(payment)}</span>
                    </Button>
                    <ConfirmButton
                      label="Take out"
                      about={about(payment)}
                      title="Take out this payment?"
                      detail={`${about(payment)} leaves the plan. The contract is still worth what it was.`}
                      submit="Take out payment"
                      action={() => removePayment(contract.id, payment.id)}
                      onDone={(saved) => {
                        onSaved(saved, 'Payment taken out.');
                      }}
                    />
                  </>
                )}
                {payment.state === 'waiting' && (
                  <ConfirmButton
                    label="Take back"
                    about={about(payment)}
                    title="Take this back from Payments?"
                    detail={`${about(payment)} is planned again, and Payments does not pay it.`}
                    submit="Take back"
                    action={() => recallPayment(contract.id, payment.id)}
                    onDone={(saved) => {
                      onSaved(saved, 'Taken back from Payments.');
                    }}
                  />
                )}
                {payment.byHand && (
                  <ConfirmButton
                    label="Not paid"
                    about={about(payment)}
                    title="Was it recorded in error?"
                    detail={`${about(payment)} is planned again, with no day it was paid. The history keeps both.`}
                    submit="Plan it again"
                    action={() => recallPayment(contract.id, payment.id)}
                    onDone={(saved) => {
                      onSaved(saved, 'Payment planned again.');
                    }}
                  />
                )}
                {(payment.state === 'in_run' || (payment.state === 'paid' && !payment.byHand)) && (
                  <span className="text-muted">Changed in Payments</span>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Payments"
      actions={
        editable &&
        contract.unplannedMinor > 0 && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Plan a payment
          </Button>
        )
      }
    >
      {contract.unplannedMinor > 0 && (
        <p className="text-body text-muted">
          {money(contract.unplannedMinor, currency)} of the contract is in no payment yet.
        </p>
      )}
      <DataTable
        caption="Payments under this contract, soonest due first"
        captionHidden
        columns={columns}
        rows={contract.payments}
        rowKey={(payment) => payment.id}
        empty={
          <Nothing>No payments planned. Plan them, and this page says when one is late.</Nothing>
        }
      />
      {open !== null && (
        <PaymentDialog
          contract={contract}
          payment={open === 'new' ? null : open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved, 'Payments saved.');
          }}
        />
      )}
      {paying !== null && (
        <PaidDialog
          contract={contract}
          payment={paying}
          onClose={() => {
            setPaying(null);
          }}
          onSaved={(saved) => {
            setPaying(null);
            onSaved(saved, 'Recorded as paid.');
          }}
        />
      )}
    </Panel>
  );
}

function ContractRecord({ loaded }: { loaded: Contract }) {
  const [contract, setContract] = useState(loaded);
  const [ending, setEnding] = useState(false);
  const action = useAction();
  const editable = useCan('dca.buying.manage') && contract.endedOn === null;
  useRecordTitle(contract.title);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadContractHistory(contract.id, query),
    [contract.id],
  );
  const { currency, state, noticeBy } = contract;
  const saved = (now: Contract, said: string) => {
    setContract(now);
    action.say(said);
  };
  return (
    <>
      <PageHeader
        title={contract.title}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            {contract.reference}
            <Tag tone={contractTones[state]}>{contractStateLabels[state]}</Tag>
          </span>
        }
        breadcrumbs={[
          { label: 'Activities', to: ACTIVITIES_PATH },
          { label: 'Contracts', to: CONTRACTS_PATH },
          { label: contract.title },
        ]}
        actions={
          editable && (
            <>
              <Button
                onClick={() => {
                  setEnding(true);
                }}
              >
                End contract
              </Button>
              <LinkButton to={changeContractPath(contract.id)} variant="primary">
                Change contract
              </LinkButton>
            </>
          )
        }
      />
      {action.said}
      {state === 'over' && contract.endsOn !== null && (
        <Notice tone="danger" title="Past its last day">
          It was to end on {formatDate(contract.endsOn)}. Record that it did, or change its last day
          if it was extended.
        </Notice>
      )}
      {state === 'ending' && contract.endsOn !== null && (
        <Notice tone="warning" title="Ending soon">
          {noticeBy === null
            ? `Its last day is ${formatDate(contract.endsOn)}.`
            : `Its last day is ${formatDate(contract.endsOn)}. To end it, give notice by ${formatDate(noticeBy)}.`}
        </Notice>
      )}
      {contract.warnings.length > 0 && (
        <Notice tone="warning" title="It went ahead in spite of a warning">
          <div className="flex flex-col gap-2">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {contract.warnings.map((warning) => (
                <li key={warning}>{contractWarningLabels[warning]}</li>
              ))}
            </ul>
            <p>Reason given: {contract.reason}</p>
          </div>
        </Notice>
      )}
      {contract.endedOn !== null && (
        <Notice tone="info" title={`Ended on ${formatDate(contract.endedOn)}`}>
          {contract.endNote === '' ? (
            'Nothing about it changes now.'
          ) : (
            <LongText label="how it went">{contract.endNote}</LongText>
          )}
        </Notice>
      )}
      <Stats
        label="Where this contract stands"
        items={[
          { label: 'Worth', value: money(contract.valueMinor, currency) },
          { label: 'Paid', value: money(contract.paidMinor, currency) },
          {
            label: 'Still to pay',
            value:
              contract.endedOn === null
                ? money(Math.max(0, contract.valueMinor - contract.paidMinor), currency)
                : 'Nothing',
            detail:
              contract.unplannedMinor > 0 && contract.endedOn === null
                ? `${money(contract.unplannedMinor, currency)} of it not planned yet`
                : undefined,
          },
        ]}
      />
      <Meter
        label="Paid so far"
        value={contract.paidMinor}
        max={contract.valueMinor}
        valueText={`${money(contract.paidMinor, currency)} of ${money(contract.valueMinor, currency)}`}
      />
      <Payments contract={contract} editable={editable} onSaved={saved} />
      <Panel title="The contract">
        <SummaryList
          items={[
            { term: 'Supplier', value: contract.supplier.name },
            {
              term: 'Project',
              value: (
                <>
                  <Link to={projectPath(contract.project.id)}>{contract.project.name}</Link>
                  {contract.project.closed && ' (closed)'}
                </>
              ),
            },
            ...(contract.purchase === null
              ? []
              : [
                  {
                    term: 'Bought through',
                    value: (
                      <Link to={purchasePath(contract.purchase.id)}>{contract.purchase.title}</Link>
                    ),
                  },
                ]),
            { term: 'Cost category', value: contract.category.label },
            {
              term: 'Signed',
              value: contract.signedOn === null ? 'Not recorded' : formatDate(contract.signedOn),
            },
            { term: 'First day', value: formatDate(contract.startsOn) },
            {
              term: 'Last day',
              value:
                contract.endsOn === null
                  ? 'None'
                  : `${formatDate(contract.endsOn)}${
                      contract.renews ? ', and it carries on unless someone ends it' : ''
                    }`,
            },
            {
              term: 'Notice',
              value:
                contract.noticeDays === null
                  ? 'Not recorded'
                  : `${count(contract.noticeDays, 'day')}${
                      noticeBy === null ? '' : `, by ${formatDate(noticeBy)}`
                    }`,
            },
          ]}
        />
      </Panel>
      <DocumentsPanel
        place={{ projectId: contract.project.id, contractId: contract.id }}
        documents={contract.documents}
        editable={!contract.project.closed}
      />
      <RecordHistory load={loadHistory} what="this contract" currency={currency} />
      {ending && (
        <EndDialog
          contract={contract}
          onClose={() => {
            setEnding(false);
          }}
          onSaved={(now) => {
            setEnding(false);
            saved(now, 'Contract ended.');
          }}
        />
      )}
    </>
  );
}

/** One contract: what was agreed, when it runs, and its payments. */
export default function ContractPage() {
  const contractId = useParam('contractId');
  const { state, retry } = useLoad(loadContract, contractId);
  return (
    <ActivitiesScreen title="Contract">
      <WhenLoaded state={state} label="Loading this contract" retry={retry}>
        {(contract) => <ContractRecord key={contract.id} loaded={contract} />}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
