// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ChoiceField,
  DateField,
  FormDialog,
  Link,
  LinkButton,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import {
  aidStandingHelp,
  aidStandingLabels,
  giftAidBarLabels,
  letterStatusLabels,
  letterWayLabels,
  paymentPlatformLabels,
  voidReasonLabels,
  voidReasons,
} from '../contracts/index.ts';
import type { Gift, GiftSource, LetterStatus, LetterWay, VoidReason } from '../contracts/index.ts';
import { loadGift, loadGiftHistory, voidGift } from './loaders.ts';
import { AidTag, FundraisingScreen, linked, SupporterLink, useParam } from './parts.tsx';
import {
  askPath,
  campaignPath,
  changeGiftPath,
  claimPath,
  depositPath,
  FUNDRAISING_PATH,
  giftPath,
  GIFTS_PATH,
  legacyPath,
  letterPath,
  NEW_DECLARATION_PATH,
  promisePath,
  THANKS_PATH,
  withQuery,
} from './paths.ts';
import { formatDate, isOnRecord, letterTones, money, personName, supporterWords } from './words.ts';

const sourcePaths: Record<GiftSource['kind'], (id: string) => string> = {
  promise: promisePath,
  legacy: legacyPath,
  ask: askPath,
};

function VoidDialog({
  gift,
  today,
  onClose,
  onDone,
}: {
  gift: Gift;
  today: string;
  onClose: () => void;
  onDone: (gift: Gift) => void;
}) {
  const [reason, setReason] = useState('');
  const [backOn, setBackOn] = useState<string | null>(today);
  // One recorded by mistake was never money, so nothing went back.
  const wentBack = reason !== '' && reason !== 'mistake';
  const form = useSubmit(['reason', 'givenBackOn'], async () => {
    onDone(
      await voidGift(gift.id, {
        reason: reason as VoidReason,
        ...(wentBack ? { givenBackOn: backOn ?? '' } : {}),
      }),
    );
  });
  return (
    <FormDialog
      title="Take out this gift"
      description={
        gift.claim === null || gift.claim.status === 'draft'
          ? 'It stays on the record, and counts towards nothing.'
          : 'It stays on the record, and counts towards nothing. Gift Aid was claimed on it, so your next claim gives that tax back.'
      }
      submit="Take out gift"
      tone="danger"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="reason"
        label="Why"
        value={reason}
        onChange={setReason}
        options={voidReasons.map((each) => ({ value: each, label: voidReasonLabels[each] }))}
        none="Choose why"
      />
      {wentBack && (
        <DateField
          form={form}
          id="givenBackOn"
          label="The day the money went back"
          hint="As your bank statement shows it. Your funds and your accounts count it from that day."
          value={backOn}
          onChange={setBackOn}
        />
      )}
    </FormDialog>
  );
}

/** Until everything a claim needs is there, the tax is only what could be claimed. */
const aidTerm = ({ claim, aid }: Gift): string =>
  claim !== null ? 'Tax claimed' : aid === 'ready' ? 'You can claim' : 'You could claim';

function GiftAidPanel({ gift }: { gift: Gift }) {
  const canGive = useCan('fundraising.gifts.manage');
  // What to do about a gift says nothing useful of one that was taken out.
  const help = gift.voidReason === null ? aidStandingHelp[gift.aid] : undefined;
  return (
    <Panel
      title="Gift Aid"
      actions={
        canGive &&
        gift.aid === 'undeclared' &&
        isOnRecord(gift.donor) && (
          <LinkButton to={withQuery(NEW_DECLARATION_PATH, { donor: gift.donor.id, gift: gift.id })}>
            Record a declaration
          </LinkButton>
        )
      }
    >
      <SummaryList
        items={[
          {
            term: 'Where it stands',
            value: (
              <span className="flex flex-col items-start gap-1">
                <AidTag aid={gift.aid} />
                {gift.aid === 'barred' && gift.giftAidBar !== null ? (
                  <span>{giftAidBarLabels[gift.giftAidBar]}</span>
                ) : (
                  help !== undefined && <span>{help}</span>
                )}
                {gift.aid === 'claimed' && gift.giftAidBar === 'platform' && (
                  <span>The giving site claimed on it too, so your tax goes back to HMRC.</span>
                )}
              </span>
            ),
          },
          ...(gift.taxMinor === null
            ? []
            : [
                {
                  term: aidTerm(gift),
                  value: money(gift.taxMinor, gift.currency),
                },
              ]),
          ...(gift.claimBy === null || gift.claim !== null
            ? []
            : [{ term: 'Last day to claim', value: formatDate(gift.claimBy) }]),
          ...(gift.claim === null
            ? []
            : [
                {
                  term: 'Claim',
                  value: (
                    <Link to={claimPath(gift.claim.id)}>Claim {String(gift.claim.number)}</Link>
                  ),
                },
              ]),
          ...gift.smallClaims.map(({ id, number, amountMinor }) => ({
            term: 'Small donation claimed on',
            value: (
              <>
                {money(amountMinor, gift.currency)} on{' '}
                <Link to={claimPath(id)}>claim {String(number)}</Link>
              </>
            ),
          })),
          ...((gift.voidReason === null && gift.giftAidBar !== 'platform') ||
          gift.claim === null ||
          gift.claim.status === 'draft'
            ? []
            : [
                {
                  term: 'Tax given back',
                  value:
                    gift.givenBack === null ? (
                      'On your next claim'
                    ) : (
                      <Link to={claimPath(gift.givenBack.id)}>
                        On claim {String(gift.givenBack.number)}
                      </Link>
                    ),
                },
              ]),
          {
            term: 'What they got back',
            value: gift.benefitMinor === 0 ? 'Nothing' : money(gift.benefitMinor, gift.currency),
          },
        ]}
      />
    </Panel>
  );
}

function GiftRecord({ loaded }: { loaded: Gift }) {
  const today = useTenantToday();
  const [gift, setGift] = useState(loaded);
  const [taking, setTaking] = useState(false);
  const action = useAction();
  const editable = useCan('fundraising.gifts.manage') && gift.voidReason === null;
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadGiftHistory(gift.id, query),
    [gift.id],
  );
  const amount = money(gift.amountMinor, gift.currency);
  const from = gift.donor === null ? gift.estate?.name : supporterWords(gift.donor);
  const title = `${amount} from ${from ?? 'nobody named'}`;
  useRecordTitle(title);
  const { source } = gift;
  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Gifts', to: GIFTS_PATH },
          { label: title },
        ]}
        actions={
          editable && (
            <>
              <Button
                variant="dangerOutline"
                onClick={() => {
                  setTaking(true);
                }}
              >
                Take out gift
              </Button>
              <LinkButton to={changeGiftPath(gift.id)} variant="primary">
                Change gift
              </LinkButton>
            </>
          )
        }
      />
      {action.said}
      {gift.voidReason !== null && (
        <Notice tone="warning" title="This gift was taken out">
          {voidReasonLabels[gift.voidReason]}
          {gift.givenBackOn !== null && ` on ${formatDate(gift.givenBackOn)}`}. It counts towards
          nothing.
          {gift.replacedBy !== null && (
            <>
              {' '}
              <Link to={giftPath(gift.replacedBy)}>See what was left of it</Link>.
            </>
          )}
        </Notice>
      )}
      <Stats
        label="This gift"
        items={[
          { label: 'Came in', value: formatDate(gift.receivedOn) },
          { label: 'Amount', value: amount },
          { label: 'Gift Aid', value: aidStandingLabels[gift.aid] },
          {
            label: 'Thanked',
            value: gift.thanked === null ? 'Not needed' : gift.thanked ? 'Yes' : 'Not yet',
            detail:
              editable && gift.thanked === false && isOnRecord(gift.donor) ? (
                <Link to={withQuery(THANKS_PATH, { donor: gift.donor.id })}>Say thank you</Link>
              ) : undefined,
          },
        ]}
      />
      <Panel title="The gift">
        <SummaryList
          items={[
            {
              term: 'From',
              value:
                gift.donor === null && gift.estate !== null ? (
                  linked(gift.estate, legacyPath, '')
                ) : (
                  <SupporterLink supporter={gift.donor} />
                ),
            },
            { term: 'Paid by', value: gift.method.label },
            { term: 'Reference', value: gift.reference ?? 'None' },
            {
              term: 'Counts towards',
              value:
                source === null ? (
                  'Nothing in particular'
                ) : (
                  <Link to={sourcePaths[source.kind](source.id)}>{source.name}</Link>
                ),
            },
            { term: 'Campaign', value: linked(gift.campaign, campaignPath, 'None') },
            ...(gift.fund === null ? [] : [{ term: 'Fund', value: gift.fund.name }]),
            {
              term: 'What the donor said it is for',
              value: gift.restriction === '' ? 'They did not say' : gift.restriction,
            },
            ...(gift.note === ''
              ? []
              : [{ term: 'Note', value: <LongText label="the note">{gift.note}</LongText> }]),
            ...(gift.importName === null
              ? []
              : [{ term: 'Imported from', value: gift.importName }]),
            ...(gift.payment === null
              ? []
              : [
                  {
                    term: 'Payment',
                    value: `${gift.payment.source ?? paymentPlatformLabels[gift.payment.platform]}, ${gift.payment.reference}${
                      gift.payment.feeMinor === 0
                        ? ''
                        : `, less a fee of ${money(gift.payment.feeMinor, gift.currency)}`
                    }`,
                  },
                ]),
            ...(gift.deposit === null
              ? []
              : [
                  {
                    term: gift.deposit.coming ? 'Due in the bank' : 'Reached the bank',
                    value: (
                      <Link to={depositPath(gift.deposit.id)}>{formatDate(gift.deposit.on)}</Link>
                    ),
                  },
                ]),
            ...(gift.replaces === null
              ? []
              : [
                  {
                    term: 'Stands in for',
                    value: <Link to={giftPath(gift.replaces)}>The whole gift</Link>,
                  },
                ]),
            { term: 'Recorded by', value: personName(gift.recordedBy) },
          ]}
        />
      </Panel>
      {(gift.aid !== 'none' || gift.claim !== null || gift.smallClaims.length > 0) && (
        <GiftAidPanel gift={gift} />
      )}
      {gift.letters.length > 0 && (
        <Panel title="Thank-yous and receipts">
          <ul className="flex flex-col gap-1 text-body">
            {gift.letters.map((letter) => (
              <li key={letter.id} className="flex flex-wrap items-center gap-2">
                <Link to={letterPath(letter.id)}>
                  {letter.receipt ? 'Receipt by email' : letterWayLabels[letter.way as LetterWay]},{' '}
                  {formatDate(letter.sentOn)}
                </Link>
                <Tag tone={letterTones[letter.status as LetterStatus]}>
                  {letterStatusLabels[letter.status as LetterStatus]}
                </Tag>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <RecordHistory load={loadHistory} what="this gift" currency={gift.currency} />
      {taking && (
        <VoidDialog
          gift={gift}
          today={today}
          onClose={() => {
            setTaking(false);
          }}
          onDone={(now) => {
            setTaking(false);
            setGift(now);
            action.say('Gift taken out.');
          }}
        />
      )}
    </>
  );
}

/** One gift: who gave it, what it is for, and where it stands. */
export default function GiftPage() {
  const giftId = useParam('giftId');
  const { state, retry } = useLoad(loadGift, giftId);
  return (
    <FundraisingScreen title="Gift">
      <WhenLoaded state={state} label="Loading this gift" retry={retry}>
        {(gift) => <GiftRecord key={gift.id} loaded={gift} />}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
