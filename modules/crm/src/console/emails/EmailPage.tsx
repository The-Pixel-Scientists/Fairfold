// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One logged email (#212): who it was between, when, what it said, its
// attachments, and the records and grants it is attached to. Reading it is
// recorded for each person it is about. A member who may change records can
// take a grant off it.

import {
  asProblem,
  Button,
  DataTable,
  Link,
  PageHeader,
  Panel,
  SaidNotice,
  Stats,
  Tag,
  useCan,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import type { LoggedEmail } from '../../contracts/index.ts';
import { useParam } from '../Gate.tsx';
import { Needs } from '../Needs.tsx';
import { CRM_PATH, organisationPath, personPath } from '../paths.ts';
import {
  emailFilePath,
  formatSent,
  loadEmail,
  matchWords,
  refusalWords,
  roleWords,
  saveEmailGrants,
} from './api.ts';

type Party = LoggedEmail['parties'][number];
type Grant = LoggedEmail['grants'][number];
type File = LoggedEmail['files'][number];

const partyColumns: readonly Column<Party>[] = [
  {
    key: 'name',
    header: 'Name',
    rowHeader: true,
    cell: (party) => (
      <Link to={party.kind === 'person' ? personPath(party.id) : organisationPath(party.id)}>
        {party.name}
      </Link>
    ),
  },
  { key: 'role', header: 'In the email as', cell: (party) => roleWords[party.role] },
];

function fileColumns(emailId: string): readonly Column<File>[] {
  return [
    {
      key: 'name',
      header: 'Attachment',
      rowHeader: true,
      cell: (file) =>
        file.fileId === null ? (
          <span className="break-all">{file.name}</span>
        ) : (
          <a className="break-all underline" href={emailFilePath(emailId, file.fileId)} download>
            {file.name}
          </a>
        ),
    },
    {
      key: 'kept',
      header: 'Kept',
      cell: (file) =>
        file.refusal === null ? (
          <Tag tone="success">Checked and kept</Tag>
        ) : (
          <span className="text-muted">{refusalWords[file.refusal]}</span>
        ),
    },
  ];
}

function Grants({
  email,
  onChanged,
}: {
  email: LoggedEmail;
  onChanged: (next: LoggedEmail, said: string) => void;
}) {
  const may = useCan('crm.records.manage');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The grant just taken off, so a slip can be put right. */
  const [taken, setTaken] = useState<Grant | null>(null);

  async function save(grantIds: readonly string[], next: Grant | null) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      onChanged(await saveEmailGrants(email, grantIds), 'Grants saved.');
      setTaken(next);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      // There is no form here to keep, so what is there now is shown and the next press goes by that.
      if (hasChanged(error)) {
        setTaken(null);
        await loadEmail(email.id).then(
          (now) => {
            onChanged(now, '');
          },
          () => undefined,
        );
      }
    } finally {
      setPending(false);
    }
  }

  const attached = email.grants.map((grant) => grant.applicationId);
  const takeOff = (grant: Grant) =>
    save(
      attached.filter((id) => id !== grant.applicationId),
      grant,
    );

  const columns: Column<Grant>[] = [
    {
      key: 'grant',
      header: 'Grant',
      rowHeader: true,
      cell: (grant) => (
        <Link to={`/submissions/${grant.applicationId}`}>{grant.label ?? 'A grant'}</Link>
      ),
    },
    { key: 'why', header: 'Why', cell: (grant) => matchWords[grant.matchedBy] },
  ];
  if (may) {
    columns.push({
      key: 'action',
      header: 'Action',
      cell: (grant) => (
        <Button onClick={() => void takeOff(grant)} aria-disabled={pending || undefined}>
          Take off<span className="sr-only"> {grant.label ?? 'this grant'}</span>
        </Button>
      ),
    });
  }
  return (
    <Panel title="Grants">
      <DataTable
        caption="The grants this email is attached to"
        captionHidden
        columns={columns}
        rows={email.grants}
        rowKey={(grant) => grant.applicationId}
        empty={
          <p className="text-muted">
            Not attached to a grant. An email is attached when it links to a grant or names its
            reference.
          </p>
        }
      />
      <div role="status">
        {taken !== null && (
          <p className="flex flex-wrap items-center gap-3 text-body">
            {taken.label ?? 'The grant'} is no longer on this email.
            <Button
              onClick={() => void save([...attached, taken.applicationId], null)}
              aria-disabled={pending || undefined}
            >
              Put it back
            </Button>
          </p>
        )}
      </div>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
    </Panel>
  );
}

function Email({ email: first }: { email: LoggedEmail }) {
  const [email, setEmail] = useState(first);
  const [said, setSaid] = useState('');
  const title = email.erased ? 'Erased email' : email.subject || '(no subject)';
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Organisations and people', to: CRM_PATH }, { label: 'Email' }]}
        title={title}
        eyebrow={email.erased ? <Tag tone="neutral">Erased</Tag> : undefined}
      />
      <SaidNotice>{said}</SaidNotice>
      <Stats
        label="About this email"
        items={[
          {
            label: email.direction === 'sent' ? 'Sent by the team' : 'Received',
            value: formatSent(email.sentAt),
            detail: email.from.name ?? email.from.address,
          },
          {
            label: email.source === 'dropped' ? 'Added by' : 'Logged by',
            value: email.loggedBy.name ?? 'A member of the team',
            detail: formatSent(email.loggedAt),
          },
          {
            label: 'Attachments kept',
            value: String(email.attachments),
            detail:
              email.files.length > email.attachments
                ? `${String(email.files.length - email.attachments)} not kept`
                : 'Every one checked for viruses',
          },
          {
            label: 'Attached to',
            value: String(email.parties.length),
            detail: `${email.parties.length === 1 ? 'record' : 'records'}, ${String(email.grants.length)} ${email.grants.length === 1 ? 'grant' : 'grants'}`,
          },
        ]}
      />
      {email.erased ? (
        <Panel title="What it said">
          <p className="max-w-prose text-body text-muted">
            Someone in this email has been erased, so what it said, who it was between and its
            attachments are gone. When it was sent and the records it was on are kept.
          </p>
        </Panel>
      ) : (
        <Panel title="What it said">
          {email.source === 'dropped' && (
            <p className="max-w-prose text-body text-muted">
              Added by hand from a file, so Fairfold could not check who sent it.
            </p>
          )}
          <dl className="grid max-w-prose grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-body">
            <dt className="text-muted">From</dt>
            <dd className="break-all">
              {email.from.name === null
                ? email.from.address
                : `${email.from.name} <${email.from.address}>`}
            </dd>
            {email.to.length > 0 && (
              <>
                <dt className="text-muted">To</dt>
                <dd className="break-all">{email.to.join(', ')}</dd>
              </>
            )}
            {email.cc.length > 0 && (
              <>
                <dt className="text-muted">Copied</dt>
                <dd className="break-all">{email.cc.join(', ')}</dd>
              </>
            )}
          </dl>
          <div className="max-h-[36rem] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-divider bg-canvas p-4 text-body">
            {email.body || 'This email had no text.'}
          </div>
          {email.bodyCut && (
            <p className="text-sm text-muted">
              This email was very long, so only the first 200,000 characters were kept.
            </p>
          )}
        </Panel>
      )}
      {email.files.length > 0 && (
        <Panel title="Attachments">
          <DataTable
            caption="This email's attachments"
            captionHidden
            columns={fileColumns(email.id)}
            rows={email.files}
            rowKey={(file) => String(file.position)}
          />
        </Panel>
      )}
      <Panel title="Records">
        <DataTable
          caption="The people and organisations this email is attached to"
          captionHidden
          columns={partyColumns}
          rows={email.parties}
          rowKey={(party) => `${party.id}-${party.role}`}
        />
      </Panel>
      <Grants
        email={email}
        onChanged={(next, words) => {
          setEmail(next);
          setSaid(words);
        }}
      />
    </>
  );
}

function Loaded({ emailId }: { emailId: string }) {
  const { state, retry } = useLoad(loadEmail, emailId);
  return (
    <WhenLoaded state={state} label="Loading the email" retry={retry}>
      {(email) => <Email email={email} />}
    </WhenLoaded>
  );
}

/** A logged email, for members who may read records. */
export default function EmailPage() {
  const emailId = useParam('emailId');
  return (
    <Needs permission="crm.records.read">
      <Loaded key={emailId} emailId={emailId} />
    </Needs>
  );
}
