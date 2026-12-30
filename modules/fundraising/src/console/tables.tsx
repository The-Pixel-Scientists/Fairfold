// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How gifts, promises, asks, legacies, campaigns and thank-yous show in a
// list, on their own pages and on a supporter's or a campaign's.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { Link, None, Tag } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import {
  legacyShareLabels,
  letterStatusLabels,
  letterWayLabels,
  likelyOf,
  promiseKindLabels,
  promiseName,
  promiseStateLabels,
  voidReasonLabels,
} from '../contracts/index.ts';
import type {
  AskRow,
  CampaignRow,
  GiftRow,
  LegacyRow,
  LetterRow,
  PromiseRow,
} from '../contracts/index.ts';
import { AidTag, Amount, SupporterLink } from './parts.tsx';
import { askPath, campaignPath, giftPath, legacyPath, letterPath, promisePath } from './paths.ts';
import {
  askTones,
  formatDate,
  legacyTones,
  letterTones,
  money,
  percentOf,
  personName,
  promiseTones,
  supporterWords,
} from './words.ts';

const Late = () => (
  <span className="mt-1 block">
    <Tag tone="danger">Late</Tag>
  </span>
);

/** `own` leaves out the donor, on that donor's page. */
export const giftColumns = (own = false): readonly Column<GiftRow>[] => [
  {
    key: 'on',
    header: 'Came in',
    rowHeader: true,
    cell: (gift) => (
      <>
        <Link to={giftPath(gift.id)}>
          {formatDate(gift.receivedOn)}
          <span className="sr-only">, {money(gift.amountMinor, gift.currency)}</span>
        </Link>
        {gift.voidReason !== null && (
          <span className="block text-sm font-normal text-muted">
            Taken out: {voidReasonLabels[gift.voidReason].toLowerCase()}
          </span>
        )}
      </>
    ),
  },
  // Second, so that a phone shows it without scrolling the table sideways.
  {
    key: 'amount',
    header: 'Amount',
    align: 'end',
    cell: (gift) => money(gift.amountMinor, gift.currency),
  },
  ...(own
    ? []
    : [
        {
          key: 'donor',
          header: 'From',
          cell: (gift: GiftRow) => (
            <span className="block min-w-32 wrap-anywhere whitespace-normal">
              {gift.donor === null && gift.estate !== null ? (
                <Link to={legacyPath(gift.estate.id)}>{gift.estate.name}</Link>
              ) : (
                <SupporterLink supporter={gift.donor} />
              )}
            </span>
          ),
        },
      ]),
  {
    key: 'how',
    header: 'How it was paid',
    cell: (gift) => (
      <>
        {gift.method.label}
        {gift.reference !== null && (
          <span className="block text-sm text-muted">{gift.reference}</span>
        )}
      </>
    ),
  },
  {
    key: 'for',
    header: 'For',
    cell: (gift) =>
      gift.campaign === null && gift.fund === null ? (
        <None words="Nothing in particular" />
      ) : (
        <span className="block min-w-32 wrap-anywhere whitespace-normal">
          {gift.campaign !== null && (
            <Link to={campaignPath(gift.campaign.id)}>{gift.campaign.name}</Link>
          )}
          {gift.fund !== null && <span className="block text-sm text-muted">{gift.fund.name}</span>}
        </span>
      ),
  },
  { key: 'aid', header: 'Gift Aid', cell: (gift) => <AidTag aid={gift.aid} /> },
  {
    key: 'thanked',
    header: 'Thanked',
    cell: (gift) =>
      gift.thanked === null ? <None words="Not wanted" /> : gift.thanked ? 'Yes' : 'Not yet',
  },
];

export const promiseColumns = (own = false): readonly Column<PromiseRow>[] => [
  {
    key: 'what',
    header: 'Promised',
    rowHeader: true,
    cell: (promise) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">
        <Link to={promisePath(promise.id)}>{promiseName(promise)}</Link>
        <span className="block text-sm font-normal text-muted">
          {promiseKindLabels[promise.kind]}, {promise.method.label.toLowerCase()}
        </span>
      </span>
    ),
  },
  ...(own
    ? []
    : [
        {
          key: 'donor',
          header: 'By',
          cell: (promise: PromiseRow) => (
            <span className="block min-w-40 wrap-anywhere whitespace-normal">
              <SupporterLink supporter={promise.donor} />
            </span>
          ),
        },
      ]),
  {
    key: 'state',
    header: 'State',
    cell: (promise) => (
      <Tag tone={promiseTones[promise.state]}>{promiseStateLabels[promise.state]}</Tag>
    ),
  },
  {
    key: 'received',
    header: 'In so far',
    align: 'end',
    cell: (promise) => money(promise.receivedMinor, promise.currency),
  },
  {
    key: 'missed',
    header: 'Missed',
    align: 'end',
    cell: (promise) => <Amount minor={promise.missedMinor || null} currency={promise.currency} />,
  },
  {
    key: 'next',
    header: 'Next due',
    cell: ({ next, currency }) =>
      next === null ? (
        <None />
      ) : (
        <>
          {formatDate(next.dueOn)}
          <span className="block text-sm text-muted">{money(next.amountMinor, currency)}</span>
        </>
      ),
  },
];

export const askColumns = (own = false): readonly Column<AskRow>[] => [
  {
    key: 'name',
    header: 'Ask',
    rowHeader: true,
    cell: (ask) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <Link to={askPath(ask.id)}>{ask.name}</Link>
        <span className="block text-sm font-normal text-muted">
          {own ? ask.kind.label : `${supporterWords(ask.party)}, ${ask.kind.label.toLowerCase()}`}
        </span>
      </span>
    ),
  },
  {
    key: 'stage',
    header: 'Stage',
    cell: (ask) => (
      <>
        <Tag tone={askTones[ask.stage.outcome]}>{ask.stage.label}</Tag>
        <span className="block text-sm text-muted">since {formatDate(ask.stageSince)}</span>
      </>
    ),
  },
  {
    key: 'amount',
    header: 'Asked for',
    align: 'end',
    cell: (ask) => (
      <>
        <Amount minor={ask.amountMinor} currency={ask.currency} />
        {ask.amountMinor !== null && ask.stage.outcome === 'open' && (
          <span className="block text-sm text-muted">
            {String(ask.likelihood)}% likely,{' '}
            {money(likelyOf(ask.amountMinor, ask.likelihood), ask.currency)}
          </span>
        )}
        {ask.receivedMinor > 0 && (
          <span className="block text-sm text-muted">
            {money(ask.receivedMinor, ask.currency)} in
          </span>
        )}
      </>
    ),
  },
  {
    key: 'next',
    header: 'Next step',
    cell: (ask) =>
      ask.nextStep === '' && ask.nextOn === null ? (
        <None words="None set" />
      ) : (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">
          {ask.nextStep === '' ? 'Not described' : ask.nextStep}
          {ask.nextOn !== null && (
            <span className="block text-sm text-muted">{formatDate(ask.nextOn)}</span>
          )}
        </span>
      ),
  },
  {
    key: 'decision',
    header: 'They decide',
    cell: (ask) => (
      <>
        {ask.decisionOn === null ? <None words="Not known" /> : formatDate(ask.decisionOn)}
        {ask.late && <Late />}
      </>
    ),
  },
  { key: 'owner', header: 'Looked after by', cell: (ask) => personName(ask.owner) },
];

export const legacyColumns: readonly Column<LegacyRow>[] = [
  {
    key: 'estate',
    header: 'Estate',
    rowHeader: true,
    cell: (legacy) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">
        <Link to={legacyPath(legacy.id)}>{legacy.estateName}</Link>
        <span className="block text-sm font-normal text-muted">
          {legacyShareLabels[legacy.share]}
        </span>
      </span>
    ),
  },
  {
    key: 'stage',
    header: 'Stage',
    cell: (legacy) => <Tag tone={legacyTones[legacy.stage.outcome]}>{legacy.stage.label}</Tag>,
  },
  {
    key: 'told',
    header: 'Told',
    cell: (legacy) => formatDate(legacy.toldOn),
  },
  {
    key: 'estimate',
    header: 'Thought to be worth',
    align: 'end',
    cell: (legacy) => <Amount minor={legacy.estimateMinor} currency={legacy.currency} />,
  },
  {
    key: 'received',
    header: 'In so far',
    align: 'end',
    cell: (legacy) => money(legacy.receivedMinor, legacy.currency),
  },
  {
    key: 'expected',
    header: 'Expected',
    cell: (legacy) => (
      <>
        {legacy.expectedOn === null ? <None words="Not known" /> : formatDate(legacy.expectedOn)}
        {legacy.late && <Late />}
      </>
    ),
  },
];

export const campaignColumns: readonly Column<CampaignRow>[] = [
  {
    key: 'name',
    header: 'Campaign',
    rowHeader: true,
    cell: (campaign) => (
      <span className="block min-w-48 wrap-anywhere whitespace-normal">
        <Link to={campaignPath(campaign.id)}>{campaign.name}</Link>
        <span className="block text-sm font-normal text-muted">
          {campaign.kind.label}
          {campaign.parent !== null && `, part of ${campaign.parent.name}`}
          {campaign.appeals > 0 && `, with ${String(campaign.appeals)} inside it`}
        </span>
      </span>
    ),
  },
  {
    key: 'ends',
    header: 'Last day',
    cell: (campaign) => (
      <>
        {campaign.endsOn === null ? <None words="No last day" /> : formatDate(campaign.endsOn)}
        {campaign.over && (
          <span className="mt-1 block">
            <Tag tone="warning">Close it</Tag>
          </span>
        )}
        {campaign.closedAt !== null && (
          <span className="mt-1 block">
            <Tag tone="neutral">Closed</Tag>
          </span>
        )}
      </>
    ),
  },
  {
    key: 'raised',
    header: 'Raised',
    align: 'end',
    cell: (campaign) => money(campaign.raisedMinor, campaign.currency),
  },
  {
    key: 'target',
    header: 'Target',
    align: 'end',
    cell: (campaign) => (
      <>
        <Amount minor={campaign.targetMinor} currency={campaign.currency} />
        {campaign.targetMinor !== null && (
          <span className="block text-sm text-muted">
            {percentOf(campaign.raisedMinor, campaign.targetMinor)} there
          </span>
        )}
      </>
    ),
  },
  {
    key: 'promised',
    header: 'Promised',
    align: 'end',
    cell: (campaign) => (
      <Amount minor={campaign.promisedMinor || null} currency={campaign.currency} />
    ),
  },
  {
    key: 'gifts',
    header: 'Gifts',
    align: 'end',
    cell: (campaign) => formatNumber(campaign.gifts),
  },
  {
    key: 'donors',
    header: 'Donors',
    align: 'end',
    cell: (campaign) => formatNumber(campaign.donors),
  },
];

export const letterColumns = (own = false): readonly Column<LetterRow>[] => [
  {
    key: 'on',
    header: 'Written',
    rowHeader: true,
    cell: (letter) => (
      <Link to={letterPath(letter.id)}>
        {formatDate(letter.sentOn)}
        <span className="sr-only"> to {supporterWords(letter.donor)}</span>
      </Link>
    ),
  },
  ...(own
    ? []
    : [
        {
          key: 'donor',
          header: 'To',
          cell: (letter: LetterRow) => (
            <span className="block min-w-40 wrap-anywhere whitespace-normal">
              <SupporterLink supporter={letter.donor} />
            </span>
          ),
        },
      ]),
  {
    key: 'way',
    header: 'How',
    cell: (letter) => (letter.receipt ? 'Receipt by email' : letterWayLabels[letter.way]),
  },
  {
    key: 'subject',
    header: 'Subject',
    cell: (letter) =>
      letter.subject === null ? (
        <None words="No letter kept" />
      ) : (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">{letter.subject}</span>
      ),
  },
  { key: 'gifts', header: 'Gifts', align: 'end', cell: (letter) => String(letter.gifts) },
  {
    key: 'status',
    header: 'State',
    cell: (letter) => (
      <Tag tone={letterTones[letter.status]}>{letterStatusLabels[letter.status]}</Tag>
    ),
  },
  { key: 'by', header: 'By', cell: (letter) => personName(letter.by) },
];
