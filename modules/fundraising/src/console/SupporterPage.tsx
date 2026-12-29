// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChartPanel,
  DataTable,
  HorizontalBars,
  Link,
  LinkButton,
  Nothing,
  Notice,
  PageHeader,
  Panel,
  Stats,
  Tag,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { ContactChoice, Supporter } from '../contracts/index.ts';
import { Declarations } from './Declarations.tsx';
import { loadSupporterAgain } from './loaders.ts';
import { FundraisingScreen, useParam } from './parts.tsx';
import {
  FUNDRAISING_PATH,
  GIFTS_PATH,
  NEW_ASK_PATH,
  NEW_GIFT_PATH,
  NEW_PROMISE_PATH,
  SETTINGS_PATH,
  SUPPORTERS_PATH,
  THANKS_PATH,
  withQuery,
} from './paths.ts';
import {
  askColumns,
  giftColumns,
  legacyColumns,
  letterColumns,
  promiseColumns,
} from './tables.tsx';
import { count, formatDate, money } from './words.ts';

/** A financial year by the calendar years it touches: "2026 to 27", or "2026". */
const yearName = (startsOn: string): string => {
  const year = Number(startsOn.slice(0, 4));
  return startsOn.endsWith('-01-01')
    ? String(year)
    : `${String(year)} to ${String(year + 1).slice(2)}`;
};

type Year = Supporter['years'][number];

/** What they gave in each financial year. */
function Years({ years, currency }: { years: readonly Year[]; currency: string }) {
  const latest = years.toReversed();
  const most = years.reduce<Year | null>(
    (top, year) => (top === null || year.amountMinor > top.amountMinor ? year : top),
    null,
  );
  if (most === null || most.amountMinor === 0) return null;
  return (
    <ChartPanel
      title="Given each year"
      takeaway={`Their most generous year was ${yearName(most.startsOn)}, at ${money(most.amountMinor, currency)}.`}
      footnote="By your financial year. Gifts in other currencies are left out."
      numbers={
        <DataTable
          caption="What they gave in each financial year, latest first"
          captionHidden
          columns={[
            {
              key: 'year',
              header: 'Year',
              rowHeader: true,
              cell: (year) => yearName(year.startsOn),
            },
            {
              key: 'amount',
              header: 'Given',
              align: 'end',
              cell: (year) => money(year.amountMinor, currency),
            },
            { key: 'gifts', header: 'Gifts', align: 'end', cell: (year) => String(year.gifts) },
          ]}
          rows={latest}
          rowKey={(year) => year.startsOn}
        />
      }
    >
      <HorizontalBars
        series={[{ name: 'Given', fill: 'fill-success' }]}
        max={most.amountMinor}
        rows={latest.map((year) => ({
          key: year.startsOn,
          label: yearName(year.startsOn),
          values: [{ value: year.amountMinor, text: money(year.amountMinor, currency) }],
        }))}
      />
    </ChartPanel>
  );
}

const yesNo = (may: boolean) => (may ? <Tag tone="success">Yes</Tag> : 'No');

const contactColumns: readonly Column<ContactChoice>[] = [
  {
    key: 'who',
    header: 'Who',
    rowHeader: true,
    cell: (row) => (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">{row.name}</span>
    ),
  },
  {
    key: 'purpose',
    header: 'About',
    cell: (row) => (
      <span className="block min-w-40 wrap-anywhere whitespace-normal">{row.purpose}</span>
    ),
  },
  { key: 'email', header: 'Email', cell: (row) => yesNo(row.email) },
  { key: 'post', header: 'Post', cell: (row) => yesNo(row.post) },
  { key: 'phone', header: 'Phone', cell: (row) => yesNo(row.phone) },
  { key: 'sms', header: 'Text message', cell: (row) => yesNo(row.sms) },
];

/** How they agreed to be asked for money, from the choices kept on the shared record. */
function Contact({ contact }: { contact: readonly ContactChoice[] | null }) {
  const canSet = useCan('fundraising.settings.manage');
  return (
    <Panel title="Asking them for money">
      {contact === null ? (
        <Nothing>
          Nobody has said which of your contact purposes cover asking for money.{' '}
          {canSet && <Link to={SETTINGS_PATH}>Choose them in settings</Link>}
        </Nothing>
      ) : contact.length === 0 ? (
        <Nothing>No contact is recorded for them in CRM, so there is nobody to ask.</Nothing>
      ) : (
        <>
          <p className="text-body text-muted">
            What they agreed to, kept on the shared record for every tool. Thanking them for a gift
            needs no agreement.
          </p>
          <DataTable
            caption="Whether each person may be asked, and how"
            captionHidden
            columns={contactColumns}
            rows={contact}
            rowKey={(row) => `${row.personId}-${row.purpose}`}
          />
        </>
      )}
    </Panel>
  );
}

function SupporterRecord({ found, onChanged }: { found: Supporter; onChanged: () => void }) {
  const { supporter, currency } = found;
  const canGive = useCan('fundraising.gifts.manage');
  const canPlan = useCan('fundraising.campaigns.manage');
  const action = useAction();
  useRecordTitle(supporter.name);
  const donor = { donor: supporter.id };
  const unthanked = found.recentGifts.some((gift) => gift.thanked === false);
  return (
    <>
      <PageHeader
        title={supporter.name}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            {supporter.kind === 'person' ? 'Person' : 'Organisation'}
            {found.regular && <Tag tone="success">Regular giver</Tag>}
          </span>
        }
        breadcrumbs={[
          { label: 'Fundraising', to: FUNDRAISING_PATH },
          { label: 'Supporters', to: SUPPORTERS_PATH },
          { label: supporter.name },
        ]}
        actions={
          <>
            {canGive && unthanked && (
              <LinkButton to={withQuery(THANKS_PATH, donor)}>Say thank you</LinkButton>
            )}
            {canGive && (
              <LinkButton to={withQuery(NEW_GIFT_PATH, donor)} variant="primary">
                Record a gift
              </LinkButton>
            )}
          </>
        }
      />
      {action.said}
      {supporter.kind === 'person' && found.undeclaredTaxMinor > 0 && (
        <Notice
          tone="info"
          title={`A declaration could bring in ${money(found.undeclaredTaxMinor, 'GBP')} of Gift Aid`}
        >
          That is on gifts already in, from the last four years.
        </Notice>
      )}
      <Stats
        label="What they have given"
        items={[
          {
            label: 'Given in all',
            value: money(found.givenMinor, currency),
            detail: count(found.gifts, 'gift'),
          },
          { label: 'This year', value: money(found.thisYearMinor, currency) },
          {
            label: 'Latest gift',
            value: found.lastGiftOn === null ? 'None yet' : formatDate(found.lastGiftOn),
            detail:
              found.firstGiftOn === null ? undefined : `First on ${formatDate(found.firstGiftOn)}`,
          },
          ...(supporter.kind === 'person'
            ? [{ label: 'Gift Aid', value: found.declared ? 'Declared' : 'Not declared' }]
            : []),
        ]}
      />
      <Panel title="Gifts">
        <DataTable
          caption="Their latest gifts"
          captionHidden
          columns={giftColumns(true)}
          rows={found.recentGifts}
          rowKey={(gift) => gift.id}
          empty={<Nothing>No gifts yet.</Nothing>}
        />
        {found.recentGifts.length < found.gifts && (
          <p className="text-body">
            <Link to={withQuery(GIFTS_PATH, donor)}>See every gift</Link>
          </p>
        )}
      </Panel>
      <Years years={found.years} currency={currency} />
      <Panel
        title="Regular gifts and pledges"
        actions={
          canGive && (
            <LinkButton to={withQuery(NEW_PROMISE_PATH, donor)}>Record a promise</LinkButton>
          )
        }
      >
        <DataTable
          caption="What they have promised"
          captionHidden
          columns={promiseColumns(true)}
          rows={found.promises}
          rowKey={(promise) => promise.id}
          empty={<Nothing>Nothing promised.</Nothing>}
        />
      </Panel>
      {supporter.kind === 'person' && (
        <Declarations
          donorId={supporter.id}
          declarations={found.declarations}
          editable={canGive}
          onSaved={(said) => {
            action.say(said);
            onChanged();
          }}
        />
      )}
      <Panel
        title="Asks"
        actions={
          canPlan && (
            <LinkButton to={withQuery(NEW_ASK_PATH, { party: supporter.id })}>
              Add an ask
            </LinkButton>
          )
        }
      >
        <DataTable
          caption="What you have asked them for"
          captionHidden
          columns={askColumns(true)}
          rows={found.asks}
          rowKey={(ask) => ask.id}
          empty={<Nothing>Nothing asked of them.</Nothing>}
        />
      </Panel>
      {found.legacies.length > 0 && (
        <Panel title="Legacies">
          <DataTable
            caption="What they left you"
            captionHidden
            columns={legacyColumns}
            rows={found.legacies}
            rowKey={(legacy) => legacy.id}
          />
        </Panel>
      )}
      <Panel title="Thank-yous">
        <DataTable
          caption="How they were thanked, latest first"
          captionHidden
          columns={letterColumns(true)}
          rows={found.letters}
          rowKey={(letter) => letter.id}
          empty={<Nothing>No thank-yous recorded.</Nothing>}
        />
      </Panel>
      <Contact contact={found.contact} />
    </>
  );
}

/** One supporter: what they gave and promised, and how to look after them. */
export default function SupporterPage() {
  const supporterId = useParam('supporterId');
  const [version, setVersion] = useState(0);
  const { state, retry } = useLoad(loadSupporterAgain, `${supporterId}/${String(version)}`);
  return (
    <FundraisingScreen title="Supporter">
      <WhenLoaded state={state} label="Loading this supporter" retry={retry}>
        {(found) => (
          <SupporterRecord
            key={found.supporter.id}
            found={found}
            onChanged={() => {
              setVersion((now) => now + 1);
            }}
          />
        )}
      </WhenLoaded>
    </FundraisingScreen>
  );
}
