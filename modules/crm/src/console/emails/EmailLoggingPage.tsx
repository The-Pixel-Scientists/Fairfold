// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Email logging (#212): the funder's logging address, whether it is on, and
// what became of the emails sent to it over the last 30 days. Counts and
// reasons only: an email itself is read from the record it was logged on.

import {
  asProblem,
  Button,
  DataTable,
  EmptyState,
  Link,
  Notice,
  PageHeader,
  Panel,
  SaidNotice,
  Stats,
  Tag,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import type { MailLogSettings } from '../../contracts/index.ts';
import { mailLogProblems } from '../../contracts/index.ts';
import { Needs } from '../Needs.tsx';
import { CRM_PATH } from '../paths.ts';
import { useStepUp } from '../useStepUp.tsx';
import { emailPath, formatSent, loadMailLog, problemWords, saveMailLog } from './api.ts';
import { SectionNav } from '../SectionNav.tsx';

type Recent = MailLogSettings['recent'][number];

const statusWords: Record<Recent['status'], string> = {
  waiting: 'Waiting',
  logged: 'Logged',
  repeated: 'Already logged',
  refused: 'Not logged',
};

const statusTones: Record<Recent['status'], TagTone> = {
  waiting: 'neutral',
  logged: 'success',
  repeated: 'info',
  refused: 'warning',
};

const recentColumns: readonly Column<Recent>[] = [
  {
    key: 'when',
    header: 'Received',
    rowHeader: true,
    cell: (row) => formatSent(row.receivedAt),
  },
  {
    key: 'status',
    header: 'What happened',
    cell: (row) => <Tag tone={statusTones[row.status]}>{statusWords[row.status]}</Tag>,
  },
  {
    key: 'detail',
    header: 'Details',
    cell: (row) =>
      row.problem !== null ? (
        problemWords[row.problem]
      ) : row.emailId !== null ? (
        <Link to={emailPath(row.emailId)}>Read the email</Link>
      ) : (
        ''
      ),
  },
];

function Address({
  settings,
  onChanged,
}: {
  settings: MailLogSettings;
  onChanged: (next: MailLogSettings, said: string) => void;
}) {
  const stepUp = useStepUp();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function change(enabled: boolean, newAddress: boolean, said: string) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      const next = await stepUp.run(() =>
        saveMailLog(
          { enabled, newAddress },
          settings.updatedAt === null ? {} : { openedAt: settings.updatedAt },
        ),
      );
      if (next !== null) onChanged(next, said);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      // There is no form here to keep, so what is there now is shown and the next press goes by that.
      if (hasChanged(error)) {
        await loadMailLog().then(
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

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const { address, enabled } = settings;
  return (
    <Panel title="Your logging address">
      {address === null ? (
        <>
          <p className="max-w-prose text-body">
            Make an address for your team to copy emails to. Each email sent to it is attached to
            the people and organisations in it, and to the grant it is about.
          </p>
          <div>
            <Button
              variant="primary"
              onClick={() => void change(true, true, 'Email logging is on.')}
              aria-disabled={pending || undefined}
            >
              Make a logging address
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <code className="break-all rounded-md border border-divider bg-canvas px-3 py-2 text-body">
              {address}
            </code>
            <Tag tone={enabled ? 'success' : 'neutral'}>{enabled ? 'On' : 'Off'}</Tag>
            <Button onClick={() => void copy(address)}>Copy the address</Button>
            <span role="status" className="text-sm text-muted empty:hidden">
              {copied ? 'Copied.' : ''}
            </span>
          </div>
          <div className="flex flex-col gap-2 text-body sm:flex-row sm:flex-wrap sm:gap-3">
            <Button
              onClick={() =>
                void change(
                  !enabled,
                  false,
                  enabled ? 'Email logging is off.' : 'Email logging is on.',
                )
              }
              aria-disabled={pending || undefined}
            >
              {enabled ? 'Switch logging off' : 'Switch logging on'}
            </Button>
            <Button
              onClick={() =>
                void change(
                  enabled,
                  true,
                  'There is a new logging address. The old one no longer works.',
                )
              }
              aria-disabled={pending || undefined}
            >
              Make a new address
            </Button>
          </div>
          <p className="max-w-prose text-sm text-muted">
            Make a new address if the old one has been shared outside your team. The old address
            stops working straight away.
          </p>
        </>
      )}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {stepUp.dialog}
    </Panel>
  );
}

function HowTo() {
  return (
    <Panel title="How your team logs an email">
      <ol className="flex max-w-prose list-decimal flex-col gap-2 pl-5 text-body">
        <li>
          When you write to a grantee or applicant, add the logging address in Bcc. When you receive
          an email, forward it to the logging address.
        </li>
        <li>
          Fairfold attaches it to everyone in the email who is in your records, and to the
          organisations they are a contact for. Your own team are left out.
        </li>
        <li>
          It is attached to a grant when the email has a link to the grant or its reference, or when
          the people in it have only one grant. You can change the grants on the email's page.
        </li>
        <li>
          Attachments are checked for viruses and kept with the email. Only emails sent from your
          own team's addresses are logged.
        </li>
      </ol>
    </Panel>
  );
}

function Settings() {
  const { state, retry } = useLoad(loadMailLog);
  const [changed, setChanged] = useState<MailLogSettings | null>(null);
  const [said, setSaid] = useState('');
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Organisations and people', to: CRM_PATH },
          { label: 'Email logging' },
        ]}
        title="Email logging"
        description="Keep the emails your team sends and receives on the records and grants they are about."
      >
        <SectionNav />
      </PageHeader>
      <SaidNotice>{said}</SaidNotice>
      <WhenLoaded state={state} label="Loading email logging" retry={retry}>
        {(loaded) => {
          const settings = changed ?? loaded;
          const { lastDays } = settings;
          const refused = mailLogProblems.reduce(
            (total, problem) => total + lastDays.refused[problem],
            0,
          );
          if (!settings.available) {
            return (
              <EmptyState title="Email logging is not set up on this server" headingLevel="h2">
                <p>
                  Whoever runs Fairfold for you connects a mail relay to it first. The self-hosting
                  guide says how. Once it is connected, you can make your logging address here.
                </p>
              </EmptyState>
            );
          }
          return (
            <>
              <Stats
                label="The last 30 days"
                items={[
                  {
                    label: 'Emails logged',
                    value: String(lastDays.logged),
                    detail: 'In the last 30 days',
                  },
                  {
                    label: 'Not logged',
                    value: String(refused),
                    detail: refused === 0 ? 'Nothing turned away' : 'Reasons below',
                  },
                  {
                    label: 'Already logged',
                    value: String(lastDays.repeated),
                    detail: 'Second copies, kept once',
                  },
                  {
                    label: 'Waiting',
                    value: String(lastDays.waiting),
                    detail: 'Logged within minutes',
                  },
                ]}
              />
              {settings.address !== null && !settings.enabled && (
                <Notice tone="warning" title="Logging is off">
                  Emails sent to the address are not logged until you switch it back on.
                </Notice>
              )}
              <Address
                settings={settings}
                onChanged={(next, words) => {
                  setChanged(next);
                  setSaid(words);
                }}
              />
              <HowTo />
              {refused > 0 && (
                <Panel title="Why emails were not logged">
                  <ul className="flex flex-col gap-1 text-body">
                    {mailLogProblems
                      .filter((problem) => lastDays.refused[problem] > 0)
                      .map((problem) => (
                        <li key={problem}>
                          {problemWords[problem]}: {lastDays.refused[problem]}
                        </li>
                      ))}
                  </ul>
                </Panel>
              )}
              <Panel title="Latest emails">
                <DataTable
                  caption="The latest emails sent to the logging address"
                  captionHidden
                  columns={recentColumns}
                  rows={settings.recent}
                  rowKey={(row) => `${row.receivedAt}-${row.status}-${row.emailId ?? ''}`}
                  empty={<p className="text-muted">No emails have been sent to the address yet.</p>}
                />
              </Panel>
            </>
          );
        }}
      </WhenLoaded>
    </>
  );
}

/** The logging address and what became of recent emails. */
export default function EmailLoggingPage() {
  return (
    <Needs permission="crm.mail_log.manage">
      <Settings />
    </Needs>
  );
}
