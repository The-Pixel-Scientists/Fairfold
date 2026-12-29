// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Tag,
  useCan,
  useListView,
  useTenantTimeZone,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { csvMoment, formatNumber } from '@pixel-scientists/domain/platform';

import type { MailingSummary } from '../contracts/index.ts';
import { loadMailings } from './loaders.ts';
import { Overview } from './Overview.tsx';
import { EngageSections, Gate, LinkButton, None, Section } from './Page.tsx';
import { mailingPath, NEW_MAILING_PATH } from './paths.ts';
import { formatMoment, stateWords } from './words.ts';

/**
 * The moment that matters for each mailing: when sending started, when a
 * scheduled one goes out, or when a draft or a cancelled one was last changed.
 */
function moment(row: MailingSummary): { words: string; at: string } {
  if ((row.state === 'sending' || row.state === 'sent') && row.queuedAt !== null) {
    return { words: 'Sent', at: row.queuedAt };
  }
  if (row.state === 'queued')
    return { words: 'Goes out', at: row.sendAfter ?? row.queuedAt ?? row.updatedAt };
  if (row.state === 'cancelled') return { words: 'Cancelled', at: row.updatedAt };
  return { words: 'Changed', at: row.updatedAt };
}

const columns: readonly Column<MailingSummary>[] = [
  {
    key: 'name',
    header: 'Mailing',
    rowHeader: true,
    sortable: true,
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 flex-col wrap-anywhere whitespace-normal">
        <Link to={mailingPath(row.id)}>{row.name}</Link>
        {row.subject !== '' && (
          <span className="text-sm font-normal text-muted">{row.subject}</span>
        )}
      </span>
    ),
  },
  {
    key: 'state',
    header: 'Status',
    cell: (row) => (
      <span className="flex flex-col items-start gap-1">
        <Tag tone={stateWords[row.state].tone}>{stateWords[row.state].label}</Tag>
        {row.state === 'queued' && row.sendAfter !== null && (
          <span className="text-sm text-muted">Sends {formatMoment(row.sendAfter)}</span>
        )}
      </span>
    ),
  },
  {
    key: 'sent',
    header: 'Sent to',
    align: 'end',
    sortable: true,
    cell: (row) =>
      row.state === 'draft' ? <None words="Not sent" /> : formatNumber(row.deliveries.sent),
  },
  {
    key: 'skipped',
    // Left out and could not be sent together; the mailing's own page tells them apart.
    header: 'Not sent',
    align: 'end',
    cell: (row) =>
      row.state === 'draft' ? (
        <None words="Not sent" />
      ) : (
        formatNumber(row.deliveries.skipped + row.deliveries.failed)
      ),
  },
  {
    key: 'when',
    header: 'When',
    sortable: true,
    cell: (row) => {
      const { words, at } = moment(row);
      return `${words} ${formatMoment(at)}`;
    },
  },
];

const states = Object.keys(stateWords) as MailingSummary['state'][];

function MailingList({ mailings }: { mailings: readonly MailingSummary[] }) {
  const timeZone = useTenantTimeZone();
  const view = useListView({
    list: 'mailings',
    noun: { one: 'mailing', other: 'mailings' },
    rows: mailings,
    search: { label: 'Mailing or subject', text: (row) => `${row.name} ${row.subject}` },
    filters: [
      {
        key: 'status',
        label: 'Status',
        all: 'Every status',
        options: states.map((state) => ({ value: state, label: stateWords[state].label })),
        matches: (row, value) => row.state === value,
      },
    ],
    sorts: {
      name: (row) => row.name,
      sent: (row) => row.deliveries.sent,
      when: (row) => moment(row).at,
    },
    csv: [
      { header: 'Mailing', value: (row) => row.name },
      { header: 'Subject', value: (row) => row.subject },
      { header: 'Status', value: (row) => stateWords[row.state].label },
      { header: 'Sent to', value: (row) => (row.state === 'draft' ? '' : row.deliveries.sent) },
      {
        header: 'Not sent',
        value: (row) =>
          row.state === 'draft' ? '' : row.deliveries.skipped + row.deliveries.failed,
      },
      {
        header: 'Sending started',
        value: (row) => (row.queuedAt === null ? '' : csvMoment(row.queuedAt, timeZone)),
      },
      { header: 'Last changed', value: (row) => csvMoment(row.updatedAt, timeZone) },
    ],
  });
  return (
    <div className="flex flex-col gap-4">
      {view.toolbar}
      <DataTable
        caption="Mailings"
        captionHidden
        columns={columns}
        rows={view.rows}
        rowKey={(row) => row.id}
        sort={view.sort}
        onSortChange={view.onSortChange}
        empty={<p className="text-body text-muted">No mailings match.</p>}
      />
      {view.pager}
    </div>
  );
}

function Mailings() {
  const { state, retry } = useLoad(loadMailings);
  const manage = useCan('engage.mailings.manage');
  return (
    <>
      <PageHeader
        title="Communications"
        description="Mailings to people who have agreed to hear from you, stories about the work you fund, your events and your public page."
        actions={
          manage && (
            <LinkButton to={NEW_MAILING_PATH} variant="primary">
              New mailing
            </LinkButton>
          )
        }
      >
        <EngageSections />
      </PageHeader>
      <Overview />
      <Section title="All mailings">
        <WhenLoaded state={state} label="Loading mailings" retry={retry}>
          {({ mailings, truncated }) =>
            mailings.length === 0 ? (
              <EmptyState
                title="No mailings yet"
                action={manage && <LinkButton to={NEW_MAILING_PATH}>Write a mailing</LinkButton>}
              >
                <p>
                  {manage
                    ? 'Write a draft, choose who it goes to, and check who it would reach before you send it.'
                    : 'Nothing has been written yet. Mailings appear here once someone who can write them starts one.'}
                </p>
              </EmptyState>
            ) : (
              <>
                {truncated === true && (
                  <Notice tone="warning" title="Only the newest mailings are listed">
                    There are more than {formatNumber(mailings.length)} mailings. The list and its
                    download hold the {formatNumber(mailings.length)} made most recently.
                  </Notice>
                )}
                <MailingList mailings={mailings} />
              </>
            )
          }
        </WhenLoaded>
      </Section>
    </>
  );
}

/** What needs doing in Communications, and the funder's mailings, newest first. */
export default function MailingsPage() {
  return (
    <Gate permission="engage.mailings.read" title="Communications">
      <Mailings />
    </Gate>
  );
}
