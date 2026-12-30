// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AmountField,
  amountOf,
  Button,
  DataTable,
  DateField,
  EmptyState,
  ErrorSummary,
  FormButtons,
  Link,
  LinkButton,
  minorOf,
  Notice,
  PageHeader,
  Panel,
  refuse,
  TextField,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useRequestKey } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  fundraisingMessages,
  fundraisingRefusals,
  paymentPlatformLabels,
} from '../contracts/index.ts';
import type { GiftRow, PaidInInput } from '../contracts/index.ts';
import { loadToPayIn, payIn } from './loaders.ts';
import { FundraisingScreen, ReadOnly } from './parts.tsx';
import {
  BANK_PATH,
  depositPath,
  FUNDRAISING_PATH,
  NEW_GIFT_PATH,
  PAYMENT_FILE_PATH,
  SETTINGS_PATH,
} from './paths.ts';
import { giftColumns } from './tables.tsx';
import { count, formatDate, money } from './words.ts';

const TITLE = 'Pay gifts in together';

/** What tells one gift from another on a paying-in slip. */
const PAY_IN_COLUMNS = giftColumns().filter(({ key }) => key !== 'aid' && key !== 'thanked');

type Loaded = Awaited<ReturnType<typeof loadToPayIn>>;

/** How many gifts from longer ago are not in the list, and a way to see them. */
function Older({ loaded: { older }, onAll }: { loaded: Loaded; onAll: () => void }) {
  if (older === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-body text-muted">
        {count(older, 'older gift')} {older === 1 ? 'has' : 'have'} no paying-in slip either.
      </p>
      <Button onClick={onAll}>Show {older === 1 ? 'it' : 'them'} too</Button>
    </div>
  );
}

function PayIn({ loaded, all, onAll }: { loaded: Loaded; all: boolean; onAll: () => void }) {
  const { gifts, fromSites, more, since, smallSince, choices } = loaded;
  const navigate = useNavigate();
  const requestKey = useRequestKey();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [arrivedOn, setArrivedOn] = useState<string | null>(choices.today);
  const [reference, setReference] = useState('');
  // Undefined until somebody types one, and then theirs stays.
  const [typedFee, setTypedFee] = useState<unknown>();
  const chosen = gifts.filter(({ id }) => selected.has(id));
  const currency = chosen[0]?.currency ?? choices.base;
  const sites = fromSites.filter(({ giftId }) => selected.has(giftId));
  const taken = sites.reduce((sum, { feeMinor }) => sum + feeMinor, 0);
  const fee = typedFee === undefined ? amountOf(taken || null, currency) : typedFee;
  const siteAid = sites.reduce((sum, { giftAidMinor }) => sum + giftAidMinor, 0);
  const siteNames = [...new Set(sites.map(({ platform }) => paymentPlatformLabels[platform]))].join(
    ' and ',
  );
  const inAll = chosen.reduce((sum, gift) => sum + gift.amountMinor, 0);
  const net = inAll - (minorOf(fee) ?? 0);

  const form = useSubmit(['giftIds', 'arrivedOn', 'reference', 'feeMinor'], async () => {
    if (chosen.length === 0) refuse('giftIds', 'Choose the gifts that were paid in.');
    if (chosen.some((gift) => gift.currency !== currency)) {
      refuse('giftIds', fundraisingRefusals.paidInCurrency);
    }
    const body: PaidInInput = {
      arrivedOn: arrivedOn ?? '',
      reference,
      feeMinor:
        fee === null || fee === ''
          ? 0
          : (minorOf(fee) ?? refuse('feeMinor', fundraisingMessages.paidInFee)),
      giftIds: chosen.map(({ id }) => id),
    };
    const { id } = await payIn(body, requestKey(body));
    navigate(depositPath(id));
  });

  if (gifts.length === 0) {
    return (
      <EmptyState
        title="No gifts are waiting to be paid in"
        action={
          <span className="flex flex-wrap gap-3">
            <LinkButton to={NEW_GIFT_PATH} variant="primary">
              Record a gift
            </LinkButton>
            <LinkButton to={SETTINGS_PATH}>See how each way of giving arrives</LinkButton>
          </span>
        }
      >
        <span className="block">
          {all
            ? 'A gift of cash or a cheque waits here until you pay it in.'
            : `A gift of cash or a cheque since ${formatDate(since)} waits here until you pay it in.`}{' '}
          Under Settings you can say which ways of giving reach the bank together.
        </span>
        <Older loaded={loaded} onAll={onAll} />
      </EmptyState>
    );
  }
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The gifts">
        <div id="giftIds" tabIndex={-1} className="flex flex-col gap-3">
          <p className="text-body text-muted">
            {all
              ? 'Every gift'
              : smallSince === null
                ? `Gifts since ${formatDate(since)}`
                : `Gifts since ${formatDate(since)}, and small donations since ${formatDate(smallSince)},`}{' '}
            that no paying-in slip has been recorded for.
          </p>
          <Older loaded={loaded} onAll={onAll} />
          <p role="status" className="text-body text-ink">
            {chosen.length === 0
              ? 'Tick each gift that was on the paying-in slip.'
              : `${count(chosen.length, 'gift')}, ${money(inAll, currency)} in all`}
          </p>
          {form.errorFor('giftIds') !== undefined && (
            <p className="text-body font-medium text-danger">{form.errorFor('giftIds')}</p>
          )}
          <DataTable
            caption="Gifts waiting to be paid in, latest first"
            captionHidden
            columns={PAY_IN_COLUMNS}
            rows={gifts}
            rowKey={(gift) => gift.id}
            selection={{
              selected,
              onSelectedChange: setSelected,
              label: (gift: GiftRow) =>
                `Choose ${money(gift.amountMinor, gift.currency)} on ${formatDate(gift.receivedOn)}`,
            }}
          />
          {more && (
            <p className="text-body text-muted">
              These are the latest {String(gifts.length)}. Pay them in, and the earlier ones show
              here.
            </p>
          )}
        </div>
      </Panel>
      <Panel title="At the bank">
        <div className="flex max-w-3xl flex-col gap-5">
          <DateField
            form={form}
            id="arrivedOn"
            label="Reached the bank on"
            value={arrivedOn}
            onChange={setArrivedOn}
          />
          <TextField
            form={form}
            id="reference"
            label="Reference"
            optional
            hint="The number on the paying-in slip, or what your statement says."
            className="max-w-64"
            value={reference}
            onChange={setReference}
          />
          <AmountField
            key={currency}
            form={form}
            id="feeMinor"
            label="Taken off first (optional)"
            hint={
              taken > 0
                ? `${siteNames} took ${money(taken, currency)} from these gifts. Change it if the bank or a card reader took more.`
                : 'Such as a card reader’s fee, or the bank’s charge for counting coins.'
            }
            value={fee}
            onChange={setTypedFee}
            currency={currency}
          />
          {siteAid > 0 && (
            <Notice
              tone="warning"
              title={`${siteNames} claimed ${money(siteAid, currency)} of Gift Aid on these gifts`}
            >
              It cannot be paid in here. If it reached the bank in this amount too,{' '}
              <Link to={PAYMENT_FILE_PATH}>take in the site’s payout report</Link> instead, and the
              payout is matched with the Gift Aid in it.
            </Notice>
          )}
          {chosen.length > 0 && (
            <p className="text-body font-semibold text-ink">
              Your statement should show {money(net, currency)}.
            </p>
          )}
        </div>
      </Panel>
      <FormButtons submit="Pay them in" form={form} cancel={BANK_PATH} />
    </form>
  );
}

/** Says which cash, cheques and card-reader gifts made up one amount on the bank statement. */
export default function PayInPage() {
  const [all, setAll] = useState('');
  const { state, retry } = useLoad(loadToPayIn, all);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <FundraisingScreen title={TITLE}>
      <PageHeader
        title={TITLE}
        description="Choose the gifts that went to the bank as one amount, such as a night’s collection tins or a handful of cheques."
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Money in the bank', to: BANK_PATH },
          { label: TITLE },
        ]}
      />
      {canGive ? (
        <WhenLoaded state={state} label="Loading gifts to pay in" retry={retry}>
          {(loaded) => (
            <PayIn
              key={all}
              loaded={loaded}
              all={all === 'yes'}
              onAll={() => {
                setAll('yes');
              }}
            />
          )}
        </WhenLoaded>
      ) : (
        <ReadOnly what="gifts" />
      )}
    </FundraisingScreen>
  );
}
