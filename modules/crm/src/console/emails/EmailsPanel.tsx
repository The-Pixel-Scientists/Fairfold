// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emails logged against a person, an organisation or a grant (#212),
// newest first, each opening on its own page. Listing them is recorded
// against the record, since a subject line can name someone.

import {
  Button,
  DataTable,
  Link,
  Panel,
  Tag,
  WhenLoaded,
  asProblem,
  useCan,
  useLoad,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { LoggedEmail, LoggedEmailPage, LoggedEmailSummary } from '../../contracts/index.ts';
import {
  EMAIL_LOGGING_PATH,
  emailPath,
  formatSent,
  loadGrantEmails,
  loadPartyEmails,
} from './api.ts';
import type { Of } from './api.ts';
import { FileEmail } from './FileEmail.tsx';

const load = (of: Of, cursor?: string): Promise<LoggedEmailPage> =>
  'party' in of ? loadPartyEmails(of.party, cursor) : loadGrantEmails(of.application, cursor);

const columns: readonly Column<LoggedEmailSummary>[] = [
  {
    key: 'subject',
    header: 'Email',
    rowHeader: true,
    cell: (email) => (
      <span className="block min-w-48 max-w-prose wrap-anywhere whitespace-normal">
        <Link to={emailPath(email.id)}>
          {email.erased ? 'Erased email' : email.subject || '(no subject)'}
        </Link>
        {!email.erased && (
          <span className="block break-all text-sm text-muted">
            {email.direction === 'sent'
              ? 'Sent by the team'
              : `From ${email.from.name ?? email.from.address}`}
          </span>
        )}
      </span>
    ),
  },
  { key: 'sent', header: 'When', cell: (email) => formatSent(email.sentAt) },
  {
    key: 'attachments',
    header: 'Attachments',
    cell: (email) =>
      email.attachments === 0 ? (
        <span className="text-muted">None</span>
      ) : (
        <Tag tone="neutral">{String(email.attachments)}</Tag>
      ),
  },
];

function Emails({ of, first }: { of: Of; first: LoggedEmailPage }) {
  const settings = useCan('crm.mail_log.manage');
  const [emails, setEmails] = useState(first.emails);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function more() {
    if (cursor === null || pending) return;
    setPending(true);
    try {
      const page = await load(of, cursor);
      setEmails([...emails, ...page.emails]);
      setCursor(page.nextCursor);
      setProblem(null);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <DataTable
        caption="Emails logged here"
        captionHidden
        columns={columns}
        rows={emails}
        rowKey={(email) => email.id}
        empty={
          <p className="max-w-prose text-muted">
            No emails here yet. Your team adds one here, or copies one to the logging address
            {settings ? (
              <>
                {' '}
                (<Link to={EMAIL_LOGGING_PATH}>see email logging</Link>)
              </>
            ) : null}
            .
          </p>
        }
      />
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {cursor !== null && (
        <div>
          <Button onClick={() => void more()} aria-disabled={pending || undefined}>
            Show more emails
          </Button>
        </div>
      )}
    </>
  );
}

/** The emails logged against one record or grant. */
export function EmailsPanel({
  onFiled,
  ...props
}: ({ partyId: string } | { applicationId: string }) & {
  /** After an email is filed here, for anything else on the page that shows it. */
  onFiled?: () => void;
}) {
  const key = 'partyId' in props ? `party:${props.partyId}` : `grant:${props.applicationId}`;
  const { state, retry } = useLoad(loadByKey, key);
  const [filed, setFiled] = useState<LoggedEmail | null>(null);
  const of: Of =
    'partyId' in props ? { party: props.partyId } : { application: props.applicationId };
  return (
    <Panel title="Emails">
      <p className="max-w-prose text-body text-muted">Only your team can see these.</p>
      <FileEmail
        of={of}
        onFiled={(email) => {
          setFiled(email);
          retry();
          onFiled?.();
        }}
      />
      <SaidNotice
        link={
          filed === null ? undefined : (
            <Link to={emailPath(filed.id)}>{filed.subject || '(no subject)'}</Link>
          )
        }
      >
        {filed === null ? '' : 'Email filed.'}
      </SaidNotice>
      <WhenLoaded state={state} label="Loading the emails" retry={retry}>
        {(first) => <Emails key={key} of={of} first={first} />}
      </WhenLoaded>
    </Panel>
  );
}

/** Loads the first page by a primitive key, so the loader keeps one identity. */
function loadByKey(key: string): Promise<LoggedEmailPage> {
  const [kind, id = ''] = key.split(':');
  return load(kind === 'party' ? { party: id } : { application: id });
}
