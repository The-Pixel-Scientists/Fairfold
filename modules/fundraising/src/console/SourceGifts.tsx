// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  Link,
  LinkButton,
  Nothing,
  Panel,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';

import { loadGiftsFrom } from './loaders.ts';
import { GIFTS_PATH, NEW_GIFT_PATH, withQuery } from './paths.ts';
import { giftColumns } from './tables.tsx';
import { count } from './words.ts';

/** The gifts a campaign, a promise, an ask or a legacy brought in, latest first. */
export function SourceGifts({
  from,
  id,
  what,
  record,
}: {
  from: 'campaign' | 'promise' | 'ask' | 'legacy';
  id: string;
  /** What brought them in, such as "this campaign". */
  what: string;
  /** What a new gift's form starts with. Leave it out where no more can be recorded. */
  record?: Readonly<Record<string, string>>;
}) {
  const { state, retry } = useLoad(loadGiftsFrom, `${from}/${id}`);
  const canGive = useCan('fundraising.gifts.manage');
  return (
    <Panel
      title="Gifts"
      actions={
        canGive &&
        record !== undefined && (
          <LinkButton to={withQuery(NEW_GIFT_PATH, record)}>Record a gift</LinkButton>
        )
      }
    >
      <WhenLoaded state={state} label="Loading gifts" retry={retry}>
        {({ gifts, total }) => (
          <>
            <DataTable
              caption={`Gifts from ${what}, latest first`}
              captionHidden
              // A promise and a legacy are each one donor's, named at the top of their page.
              columns={giftColumns(from === 'promise' || from === 'legacy')}
              rows={gifts}
              rowKey={(gift) => gift.id}
              empty={<Nothing>No gifts recorded for {what} yet.</Nothing>}
            />
            {gifts.length < total && (
              <p className="text-body">
                <Link to={withQuery(GIFTS_PATH, { [from]: id })}>
                  See all {count(total, 'gift')}
                </Link>
              </p>
            )}
          </>
        )}
      </WhenLoaded>
    </Panel>
  );
}
