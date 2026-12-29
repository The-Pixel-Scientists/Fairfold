// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  BulkActionBar,
  Button,
  DataTable,
  EmptyState,
  FormDialog,
  Link,
  LinkButton,
  Nothing,
  PagedToolbar,
  PageHeader,
  Pager,
  Panel,
  PartyField,
  Select,
  Tag,
  useAction,
  useCan,
  useLoad,
  usePagedList,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column, FoundParty } from '@pixel-scientists/ui';
import { useState } from 'react';

import { paymentShowLabels, paymentShows } from '../contracts/index.ts';
import type { PaymentRow } from '../contracts/index.ts';
import {
  bringPaymentBack,
  givePaymentsBack,
  leavePaymentsOut,
  loadPayments,
  matchPayment,
  recordPayments,
} from './loaders.ts';
import type { FormChoices } from './loaders.ts';
import { CampaignField, chosen, FundField } from './money-fields.tsx';
import { FundraisingScreen, FundraisingSections } from './parts.tsx';
import {
  depositPath,
  FUNDRAISING_PATH,
  giftPath,
  NEW_SERVICE_PATH,
  PAYMENT_FILE_PATH,
  SERVICES_PATH,
} from './paths.ts';
import { cameIn, firstChoice, personIn, toRecord, wentBack } from './payments/choices.ts';
import type { Choice, Whose } from './payments/choices.ts';
import { giftWords, paymentColumns, paymentStateColumn } from './payments/columns.tsx';
import { count, formatDate, money } from './words.ts';

const TITLE = 'Payments';

type Loaded = Awaited<ReturnType<typeof loadPayments>>;

function DetailsDialog({
  row,
  choice,
  choices,
  onClose,
  onDone,
}: {
  row: PaymentRow;
  choice: Choice;
  choices: FormChoices['choices'];
  onClose: () => void;
  onDone: (choice: Choice) => void;
}) {
  const [donor, setDonor] = useState<FoundParty | null>(
    choice.whose === 'picked'
      ? choice.picked
      : choice.whose === 'found'
        ? (row.match?.donor ?? null)
        : null,
  );
  const [campaignId, setCampaignId] = useState(choice.campaignId ?? '');
  const [fundId, setFundId] = useState(choice.fundId ?? '');
  const form = useSubmit(['donorId', 'campaignId', 'fundId'], () => {
    const found = row.match?.donor ?? null;
    onDone({
      whose:
        donor === null
          ? choice.whose === 'found' || choice.whose === 'picked'
            ? 'unnamed'
            : choice.whose
          : donor.id === found?.id
            ? 'found'
            : 'picked',
      picked: donor,
      campaignId: chosen(campaignId),
      fundId: chosen(fundId),
    });
    return Promise.resolve();
  });
  return (
    <FormDialog
      title={`${money(row.amountMinor, row.currency)} on ${formatDate(row.takenOn)}`}
      description="Nothing is recorded until you choose the payment and record it."
      submit="Use these"
      form={form}
      onClose={onClose}
    >
      <PartyField
        id="donorId"
        label="Donor"
        hint="Search the shared record for whoever this is from."
        party={donor}
        onChange={setDonor}
        error={form.errorFor('donorId')}
      />
      <CampaignField
        form={form}
        choices={choices}
        current={row.match?.campaign ?? null}
        currency={row.currency}
        value={campaignId}
        onChange={(value) => {
          setCampaignId(value);
          const campaign = choices.campaigns.find(({ id }) => id === value);
          if (fundId === '') setFundId(campaign?.fundId ?? '');
        }}
      />
      <FundField
        form={form}
        choices={choices}
        current={row.match?.fund ?? null}
        value={fundId}
        onChange={setFundId}
      />
    </FormDialog>
  );
}

/** What money that went back does, in a sentence. */
function BackWords({
  back,
  currency,
}: {
  back: NonNullable<PaymentRow['back']>;
  currency: string;
}) {
  const { effect, gift, leftMinor, claimed } = back;
  const link = gift !== null && <Link to={giftPath(gift.id)}>{giftWords(gift)}</Link>;
  const words = {
    take_out: <>Takes out the gift of {link}.</>,
    reduce: (
      <>
        Leaves {money(leftMinor, currency)} of the gift of {link}.
      </>
    ),
    nothing: <>The gift of {link} was taken out already, so nothing changes.</>,
    payment_first: <>Check the payment it belongs to first.</>,
    on_draft: (
      <>
        The gift of {link} is on the Gift Aid claim you are making up. Take it off the claim first.
      </>
    ),
    unknown: <>The payment it belongs to is not here. If it was a gift, change that by hand.</>,
  }[effect];
  return (
    <span className="flex min-w-56 flex-col gap-1 whitespace-normal">
      <span>{words}</span>
      {claimed && (effect === 'take_out' || effect === 'reduce') && (
        <span className="text-sm text-muted">
          Gift Aid was claimed on it, so your next claim gives that tax back.
        </span>
      )}
    </span>
  );
}

function Found({ row }: { row: PaymentRow }) {
  const { match } = row;
  if (match === null) return null;
  return (
    <span className="flex flex-col items-start gap-1 text-sm whitespace-normal">
      {match.same !== null && <Tag tone="warning">Looks recorded already</Tag>}
      {match.by === 'payer' && 'Has paid this way before'}
      {match.by === 'email' && 'Same email address'}
      {match.by === 'reference' && 'Same reference as an earlier gift'}
      {match.by === 'name' && <Tag tone="warning">Same name only, so check</Tag>}
      {match.by === 'several' && <Tag tone="warning">More than one person has this name</Tag>}
      {match.by === 'none' && <span className="text-muted">Not known</span>}
      {match.promiseId !== null && <span>Counts towards what they promised</span>}
    </span>
  );
}

function List({
  loaded,
  list,
  action,
  onDone,
}: {
  loaded: Loaded;
  list: ReturnType<typeof usePagedList>;
  action: Action;
  onDone: () => void;
}) {
  const { list: found, sources, choices } = loaded;
  const canConnect = useCan('fundraising.settings.manage');
  const mayAdd = choices.mayAddPeople;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState<Readonly<Record<string, Choice>>>({});
  const [open, setOpen] = useState<PaymentRow | null>(null);
  const choiceOf = (row: PaymentRow): Choice => said[row.id] ?? firstChoice(row, mayAdd);
  const say = (row: PaymentRow, choice: Choice) => {
    setSaid((now) => ({ ...now, [row.id]: choice }));
  };

  const picked = found.payments.filter(({ id }) => selected.has(id));
  const incoming = picked.filter(cameIn);
  const back = picked.filter(wentBack);

  const record = () =>
    void action.run(
      async () => {
        // One recorded by hand already is matched to its gift, so nothing is counted twice.
        const same = incoming.filter((row) => choiceOf(row).whose === 'same');
        const fresh = incoming.filter((row) => choiceOf(row).whose !== 'same');
        if (fresh.length > 0) {
          await recordPayments({
            payments: fresh.map((row) => toRecord(row, choiceOf(row), mayAdd)),
          });
        }
        for (const row of same) {
          if (row.match?.same) await matchPayment(row.id, row.match.same.id);
        }
        return { fresh: fresh.length, same: same.length };
      },
      (done) => {
        onDone();
        return [
          done.fresh > 0 ? `${count(done.fresh, 'gift')} recorded.` : '',
          done.same > 0
            ? `${count(done.same, 'payment')} matched to ${done.same === 1 ? 'a gift' : 'gifts'} you had.`
            : '',
        ]
          .filter(Boolean)
          .join(' ');
      },
    );

  const columns: readonly Column<PaymentRow>[] = [
    ...paymentColumns,
    {
      key: 'becomes',
      header: 'What it is',
      cell: (row) => {
        if (row.back !== null) return <BackWords back={row.back} currency={row.currency} />;
        if (!cameIn(row)) return paymentStateColumn.cell(row);
        const choice = choiceOf(row);
        const person = personIn(row, mayAdd);
        const { match } = row;
        return (
          <span className="flex min-w-60 flex-col items-start gap-1.5">
            <Select
              aria-label={`Record ${money(row.amountMinor, row.currency)} on ${formatDate(row.takenOn)} as from`}
              value={choice.whose}
              onChange={(event) => {
                say(row, { ...choice, whose: event.currentTarget.value as Whose });
              }}
            >
              {match?.same && (
                <option value="same">
                  The gift of {giftWords(match.same)} you recorded on{' '}
                  {formatDate(match.same.receivedOn)}
                </option>
              )}
              {match?.donor && <option value="found">{match.donor.name}</option>}
              {choice.picked !== null && choice.picked.id !== match?.donor?.id && (
                <option value="picked">{choice.picked.name}</option>
              )}
              {person !== null && (
                <option value="new">
                  Add {person.firstName} {person.lastName}
                </option>
              )}
              <option value="unnamed">Nobody named</option>
            </Select>
            <Found row={row} />
            {choice.whose !== 'same' && (
              <Button
                variant="quiet"
                onClick={() => {
                  setOpen(row);
                }}
              >
                Choose somebody else, or what it is for
              </Button>
            )}
          </span>
        );
      },
    },
    {
      key: 'payout',
      header: 'Reached the bank',
      cell: (row) =>
        row.payout === null ? (
          <span className="text-muted">Not yet</span>
        ) : (
          <Link to={depositPath(row.payout.id)}>{formatDate(row.payout.on)}</Link>
        ),
    },
    {
      key: 'undo',
      header: 'Put right',
      cell: (row) =>
        row.status === 'left_out' ? (
          <Button
            variant="quiet"
            onClick={() =>
              void action.run(
                () => bringPaymentBack(row.id),
                () => {
                  onDone();
                  return 'It is back on the list to check.';
                },
              )
            }
          >
            Check it again
          </Button>
        ) : row.status === 'recorded' && row.kind === 'payment' ? (
          <Button
            variant="quiet"
            onClick={() =>
              void action.run(
                () => leavePaymentsOut([row.id]),
                () => {
                  onDone();
                  return 'The gift was taken out, and the payment is marked as not a gift.';
                },
              )
            }
          >
            It was not a gift
          </Button>
        ) : null,
    },
  ];

  if (!found.connected) {
    return (
      <EmptyState
        title="No payments have come in yet"
        action={
          <span className="flex flex-wrap gap-3">
            {canConnect && (
              <LinkButton to={NEW_SERVICE_PATH} variant="primary">
                Connect a payment service
              </LinkButton>
            )}
            <LinkButton to={PAYMENT_FILE_PATH}>Take in a giving site’s file</LinkButton>
          </span>
        }
      >
        Connect Stripe, PayPal or GoCardless, or take in a file from JustGiving or Enthuse. Each
        payment waits here until somebody says whose it is.
      </EmptyState>
    );
  }
  return (
    <Panel title="Payments found">
      <PagedToolbar
        list={list}
        search="Name, email or reference"
        filters={[
          {
            name: 'show',
            label: 'Show',
            options: paymentShows.map((show) => ({ value: show, label: paymentShowLabels[show] })),
          },
          ...(sources.length > 1
            ? [
                {
                  name: 'source',
                  label: 'From',
                  options: [
                    { value: '', label: 'Anywhere' },
                    ...sources.map(({ id, name }) => ({ value: id, label: name })),
                  ],
                },
              ]
            : []),
        ]}
        found={count(found.total, 'payment')}
      />
      {found.payments.some((row) => row.status === 'waiting') && (
        <BulkActionBar
          count={picked.length}
          noun={{ one: 'payment', other: 'payments' }}
          onClear={() => {
            setSelected(new Set());
          }}
        >
          <Button
            variant="primary"
            aria-disabled={incoming.length === 0 || undefined}
            onClick={() => {
              if (incoming.length > 0) record();
            }}
          >
            Record {count(incoming.length, 'gift')}
          </Button>
          {found.payments.some(wentBack) && (
            <Button
              aria-disabled={back.length === 0 || undefined}
              onClick={() => {
                if (back.length === 0) return;
                void action.run(
                  () => givePaymentsBack(back.map(({ id }) => id)),
                  ({ payments }) => {
                    onDone();
                    return `${count(payments, 'gift')} put right.`;
                  },
                );
              }}
            >
              Put {count(back.length, 'gift')} right
            </Button>
          )}
          <Button
            aria-disabled={picked.length === 0 || undefined}
            onClick={() => {
              if (picked.length === 0) return;
              void action.run(
                () => leavePaymentsOut(picked.map(({ id }) => id)),
                ({ payments }) => {
                  onDone();
                  return `${count(payments, 'payment')} marked as not ${payments === 1 ? 'a gift' : 'gifts'}.`;
                },
              );
            }}
          >
            Not gifts
          </Button>
        </BulkActionBar>
      )}
      <DataTable
        caption="Payments, latest first"
        captionHidden
        columns={columns}
        rows={found.payments}
        rowKey={(row) => row.id}
        selection={{
          selected,
          onSelectedChange: setSelected,
          label: (row: PaymentRow) =>
            `Choose ${money(row.amountMinor, row.currency)} on ${formatDate(row.takenOn)}`,
          selectable: (row: PaymentRow) => row.status === 'waiting',
        }}
        empty={
          <Nothing>
            {list.value('show') === '' || list.value('show') === 'waiting'
              ? 'Every payment has been checked.'
              : 'No payments match.'}
          </Nothing>
        }
      />
      <Pager
        list={list}
        page={found.page}
        pageSize={found.pageSize}
        total={found.total}
        label="Pages of payments"
      />
      {open !== null && (
        <DetailsDialog
          row={open}
          choice={choiceOf(open)}
          choices={choices}
          onClose={() => {
            setOpen(null);
          }}
          onDone={(choice) => {
            say(open, choice);
            setOpen(null);
          }}
        />
      )}
    </Panel>
  );
}

/** The list itself, which says who paid until somebody has dealt with it. */
function Payments() {
  const list = usePagedList();
  const [version, setVersion] = useState(0);
  const key = `${list.key}#${String(version)}`;
  const { state, retry } = useLoad(loadPayments, key);
  const action = useAction();
  return (
    <>
      {action.said}
      <WhenLoaded state={state} label="Loading payments" retry={retry}>
        {(loaded) => (
          <List
            key={key}
            loaded={loaded}
            list={list}
            action={action}
            onDone={() => {
              setVersion((now) => now + 1);
            }}
          />
        )}
      </WhenLoaded>
    </>
  );
}

/** Payments the services and giving sites took, each waiting for somebody to say whose it is. */
export default function PaymentsPage() {
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Money taken by a payment service or a giving site. Say whose each one is and it becomes a gift."
        breadcrumbs={[{ label: 'Fundraising', to: FUNDRAISING_PATH }, { label: TITLE }]}
        actions={
          <>
            <LinkButton to={SERVICES_PATH}>Payment services</LinkButton>
            {canGive && <LinkButton to={PAYMENT_FILE_PATH}>Take in a file</LinkButton>}
          </>
        }
      >
        <FundraisingSections />
      </PageHeader>
      {canGive ? (
        <Payments />
      ) : (
        <EmptyState title="Payments are for people who record gifts">
          <span className="block">
            Each one says who paid, before anybody has checked it. Once it is a gift, it shows under
            Gifts.
          </span>
          <AccessAdvice>Ask an administrator if you need to check payments.</AccessAdvice>
        </EmptyState>
      )}
    </FundraisingScreen>
  );
}
