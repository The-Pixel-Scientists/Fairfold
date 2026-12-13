// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DataTable,
  EmptyState,
  Link,
  PageHeader,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';

import type { MailingSummary } from '../contracts/index.ts';
import { loadMailings } from './loaders.ts';
import { Gate, LinkButton, None } from './Page.tsx';
import { mailingPath, NEW_MAILING_PATH, STORIES_PATH } from './paths.ts';
import { formatMoment, stateWords } from './words.ts';

const columns: readonly Column<MailingSummary>[] = [
  {
    key: 'name',
    header: 'Mailing',
    rowHeader: true,
    cell: (row) => (
      <span className="flex min-w-48 max-w-96 flex-col whitespace-normal">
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
    cell: (row) => <Tag tone={stateWords[row.state].tone}>{stateWords[row.state].label}</Tag>,
  },
  {
    key: 'sent',
    header: 'Sent to',
    align: 'end',
    cell: (row) =>
      row.state === 'draft' ? (
        <None words="Not sent" />
      ) : (
        row.deliveries.sent.toLocaleString('en-GB')
      ),
  },
  {
    key: 'skipped',
    header: 'Left out',
    align: 'end',
    cell: (row) =>
      row.state === 'draft' ? (
        <None words="Not sent" />
      ) : (
        (row.deliveries.skipped + row.deliveries.failed).toLocaleString('en-GB')
      ),
  },
  { key: 'updated', header: 'Last changed', cell: (row) => formatMoment(row.updatedAt) },
];

function Mailings() {
  const { state, retry } = useLoad(loadMailings);
  const manage = useCan('engage.mailings.manage');
  return (
    <>
      <PageHeader
        title="Communications"
        description="A mailing is an email you write once and send to a group of people, such as a newsletter or an invitation. It only goes to people who have agreed to hear from you."
        actions={
          <>
            <LinkButton to={STORIES_PATH}>Stories</LinkButton>
            {manage && (
              <LinkButton to={NEW_MAILING_PATH} variant="primary">
                New mailing
              </LinkButton>
            )}
          </>
        }
      />
      <WhenLoaded state={state} label="Loading mailings" retry={retry}>
        {({ mailings }) =>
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
            <DataTable
              caption="Mailings"
              captionHidden
              columns={columns}
              rows={mailings}
              rowKey={(row) => row.id}
            />
          )
        }
      </WhenLoaded>
    </>
  );
}

/** The funder's mailings, newest first. */
export default function MailingsPage() {
  return (
    <Gate permission="engage.mailings.read" title="Communications">
      <Mailings />
    </Gate>
  );
}
