// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import { Stats, useLoad, useTenantTimeZone, useWording, WhenLoaded } from '@pixel-scientists/ui';
import type { StatItem } from '@pixel-scientists/ui';

import { getResponseTotals } from '../../contracts/index.ts';
import type { ResponseTotals } from '../../contracts/index.ts';
import { followUpKeys } from '../words.ts';
import { queryOf, readKey } from './filters.ts';
import type { Filters } from './filters.ts';

function load(key: string): Promise<ResponseTotals> {
  const { formId, filters, zone } = readKey(key);
  return call(getResponseTotals, { params: { formId }, query: queryOf(filters, zone) });
}

function itemsOf(totals: ResponseTotals, word: ReturnType<typeof useWording>): StatItem[] {
  const { received, signedIn, anonymous, responseLimit, places, followUp } = totals;
  const bothWays = signedIn > 0 && anonymous > 0;
  const details = [
    received > 0 && !bothWays && (anonymous > 0 ? 'All anonymous' : 'All signed in'),
  ].filter((detail) => detail !== false);
  const items: StatItem[] = [
    {
      label: 'Received',
      value: formatNumber(received),
      ...(details.length === 0 ? {} : { detail: details.join('. ') }),
    },
  ];
  if (responseLimit !== null && places !== null) {
    const others = [
      places.waiting > 0 && `${formatNumber(places.waiting)} waiting`,
      places.givenUp > 0 && `${formatNumber(places.givenUp)} given up`,
    ]
      .filter(Boolean)
      .join(', ');
    items.push({
      label: 'Places taken',
      value: formatNumber(places.held),
      detail: `of ${formatNumber(responseLimit)}${others === '' ? '' : ` (${others})`}`,
    });
  }
  if (followUp !== null) {
    items.push({
      label: 'To follow up',
      value: formatNumber(followUp.new + followUp.inHand),
      detail: [
        `${word(followUpKeys.new)}: ${formatNumber(followUp.new)}`,
        `${word(followUpKeys.in_hand)}: ${formatNumber(followUp.inHand)}`,
        `${word(followUpKeys.done)}: ${formatNumber(followUp.done)}`,
      ].join(', '),
    });
  }
  if (bothWays) {
    items.push(
      { label: 'Signed in', value: formatNumber(signedIn) },
      { label: 'Anonymous', value: formatNumber(anonymous) },
    );
  }
  // Only an anonymous sender is asked for the check.
  if (anonymous > 0) {
    items.push({
      label: 'Sent without the browser check',
      value: formatNumber(totals.sentWithoutCheck),
    });
  }
  items.push({
    label: 'Marked as spam',
    value: formatNumber(totals.spam),
    detail: 'Not in any other count',
  });
  return items;
}

/** How many responses match the filters. Counts only: no answer is ever counted here. */
export function Totals({ formId, filters }: { formId: string; filters: Filters }) {
  const zone = useTenantTimeZone();
  const word = useWording();
  const { state, retry } = useLoad(load, JSON.stringify({ formId, filters, zone }));
  return (
    <WhenLoaded state={state} label="Loading totals" retry={retry}>
      {(totals) => (
        <Stats label="Response totals for the filters chosen" items={itemsOf(totals, word)} />
      )}
    </WhenLoaded>
  );
}
