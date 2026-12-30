// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payees with one bank account between them (ADR 0043, issue 396), so
// someone can find out why. It names the two records and never the account:
// Payments compares sealed details by fingerprint, and this page is told
// only which two match. It is advisory. Nothing here holds a payment, and
// dismissing a pair says who looked into it and what they found.

import { csvDay } from '@pixel-scientists/domain/platform';
import {
  Button,
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Stats,
  Tag,
  WhenLoaded,
  useCan,
  useListView,
  useLoad,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { DuplicateFlag, SharedBankDetailsList } from '../../contracts/index.ts';
import { Gate } from '../Gate.tsx';
import { loadSharedDetails } from '../loaders.ts';
import { SectionNav } from '../SectionNav.tsx';
import { dismissReasonWords, formatDay, formatMoment } from '../words.ts';
import { DismissDialog } from './DismissDialog.tsx';

type Pair = SharedBankDetailsList['pairs'][number];
type Sharer = Pair['party'];

const load = () => loadSharedDetails();

const names = (pair: Pair) => `${pair.party.name} and ${pair.otherParty.name}`;

function Sharer({ sharer, linked }: { sharer: Sharer; linked: boolean }) {
  if (!linked) return <>{sharer.name}</>;
  const folder = sharer.kind === 'person' ? 'people' : 'organisations';
  return <Link to={`/crm/${folder}/${sharer.id}`}>{sharer.name}</Link>;
}

function Pairs({ list }: { list: SharedBankDetailsList }) {
  const readsCrm = useCan('crm.records.read');
  const timeZone = useTenantTimeZone();
  const [dismissing, setDismissing] = useState<DuplicateFlag | null>(null);
  const [changed, setChanged] = useState<ReadonlyMap<string, DuplicateFlag>>(new Map());
  const [said, setSaid] = useState('');
  const pairs = list.pairs.map((pair) => ({
    ...pair,
    flag: changed.get(pair.flag.id) ?? pair.flag,
  }));
  const open = pairs.filter(({ flag }) => flag.dismissal === null).length;

  const columns: readonly Column<Pair>[] = [
    {
      key: 'party',
      header: 'Payee',
      rowHeader: true,
      sortable: true,
      cell: (pair) => <Sharer sharer={pair.party} linked={readsCrm} />,
    },
    {
      key: 'other',
      header: 'Same account as',
      sortable: true,
      cell: (pair) => <Sharer sharer={pair.otherParty} linked={readsCrm} />,
    },
    {
      key: 'since',
      header: 'Since',
      sortable: true,
      cell: (pair) => formatDay(csvDay(pair.since, timeZone)),
    },
    {
      key: 'status',
      header: 'Status',
      cell: ({ flag }) =>
        flag.dismissal === null ? (
          <Tag tone="warning">Open</Tag>
        ) : (
          <span className="flex flex-col">
            <Tag tone="neutral">Dismissed</Tag>
            <span className="text-sm text-muted">
              {`${dismissReasonWords[flag.dismissal.reason]}, ${formatMoment(flag.dismissal.dismissedAt)}`}
            </span>
          </span>
        ),
    },
    {
      key: 'action',
      header: 'Action',
      cell: (pair) =>
        pair.flag.dismissal === null ? (
          <Button
            onClick={() => {
              setSaid('');
              setDismissing(pair.flag);
            }}
          >
            Dismiss <span className="sr-only">{names(pair)}</span>
          </Button>
        ) : (
          <span className="text-muted">None needed</span>
        ),
    },
  ];

  const view = useListView({
    list: 'shared_bank_details',
    noun: { one: 'pair', other: 'pairs' },
    fileName: 'shared-bank-details',
    rows: pairs,
    search: { label: 'Payee', text: names },
    filters: [
      {
        key: 'status',
        label: 'Status',
        all: 'Any',
        options: [
          { value: 'open', label: 'Open' },
          { value: 'dismissed', label: 'Dismissed' },
        ],
        matches: ({ flag }, value) => (flag.dismissal === null) === (value === 'open'),
      },
    ],
    sorts: {
      party: (pair) => pair.party.name,
      other: (pair) => pair.otherParty.name,
      since: (pair) => pair.since,
    },
    csv: [
      { header: 'Payee', value: (pair) => pair.party.name },
      { header: 'Same account as', value: (pair) => pair.otherParty.name },
      { header: 'Since', value: (pair) => csvDay(pair.since, timeZone) },
      {
        header: 'Status',
        value: ({ flag }) => (flag.dismissal === null ? 'Open' : 'Dismissed'),
      },
      {
        header: 'Reason',
        value: ({ flag }) =>
          flag.dismissal === null ? '' : dismissReasonWords[flag.dismissal.reason],
      },
    ],
  });

  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label="Shared bank details at a glance"
        items={[
          {
            label: 'To look into',
            value: String(open),
            detail: open === 0 ? 'Nothing waiting' : 'Ask each payee whose account it is.',
          },
          { label: 'Looked into', value: String(pairs.length - open) },
        ]}
      />
      <Notice tone="info" title="A shared account is not always a problem">
        Charities can share a treasurer, or one can hold money for another. It can also mean someone
        has changed a payee’s details to their own. Nothing is held while you ask. To stop a
        payment, leave it out of the next run in Payments.
      </Notice>
      {list.truncated && (
        <p className="text-body text-muted">
          Showing the newest {String(pairs.length)} pairs. There are more.
        </p>
      )}
      <section className="flex flex-col gap-3">
        {pairs.length > 0 && view.toolbar}
        <DataTable
          caption="Payees with the same bank details, newest first"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(pair) => pair.flag.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
          empty={
            pairs.length === 0 ? (
              <EmptyState title="No payees share bank details" headingLevel="h2">
                <p>
                  When Payments holds the same account for two payees, the pair shows here. It needs
                  Payments to be switched on.
                </p>
              </EmptyState>
            ) : (
              <p className="text-body text-muted">No pairs match.</p>
            )
          }
        />
        {view.pager}
      </section>
      <p role="status" className="text-body text-success empty:hidden">
        {said}
      </p>
      <DismissDialog
        flag={dismissing}
        onClose={() => {
          setDismissing(null);
        }}
        onDismissed={(flag) => {
          setChanged(new Map([...changed, [flag.id, flag]]));
          setSaid('Pair dismissed.');
        }}
      />
    </div>
  );
}

function Loaded() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading shared bank details" retry={retry}>
      {(list) => <Pairs list={list} />}
    </WhenLoaded>
  );
}

/** Every pair of payees with the same bank account on file. */
export default function SharedDetailsPage() {
  return (
    <Gate permission="assure.duplicates.review">
      <PageHeader
        title="Shared bank details"
        description="Payees whose bank details are also on file for another payee. The account itself is never shown here."
      >
        <SectionNav />
      </PageHeader>
      <Loaded />
    </Gate>
  );
}
