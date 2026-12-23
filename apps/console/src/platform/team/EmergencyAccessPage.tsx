// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emergency access (ADR 0037), from both sides. Whoever may open a record in
// an emergency sees what they have open. Whoever may check that sees what is
// waiting for them, and the records nobody left on them can open.

import { messages } from '@pixel-scientists/domain/platform';
import {
  handOnRecord,
  listBreakGlassQueue,
  listOwnBreakGlass,
  listUnreachedRecords,
} from '@pixel-scientists/domain/platform/team';
import type { UnreachedRecord } from '@pixel-scientists/domain/platform/team';
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  FormField,
  Notice,
  PageHeader,
  PageHeading,
  Select,
  WhenLoaded,
  asProblem,
  useCan,
  useLoad,
  ErrorSummary,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useId, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

import { callApi } from '../../api.ts';
import { GrantsTable, QueueTable, recordKind } from './GrantsTable.tsx';

const loadGrants = () => callApi(listOwnBreakGlass, {}).then(({ grants }) => grants);
const loadQueue = () => callApi(listBreakGlassQueue, {}).then(({ grants }) => grants);
const loadUnreached = () => callApi(listUnreachedRecords, {});

type Unreached = Awaited<ReturnType<typeof loadUnreached>>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold tracking-tight text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

const quiet = 'text-body text-muted';

function Waiting() {
  const { state, retry } = useLoad(loadQueue);
  return (
    <Section title="Waiting for you to check">
      <WhenLoaded state={state} label="Loading what is waiting" retry={retry}>
        {(grants) =>
          grants.length === 0 ? (
            <p className={quiet}>Nobody has used emergency access without it being checked.</p>
          ) : (
            <QueueTable grants={grants} />
          )
        }
      </WhenLoaded>
    </Section>
  );
}

const MISSING = 'Choose who should have it.';

function HandOnDialog({
  record,
  members,
  onDone,
  onClose,
}: {
  record: UnreachedRecord;
  members: Unreached['members'];
  onDone: (said: string) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const [to, setTo] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** How many times it was sent with nothing chosen; 0 once something is. */
  const [missing, setMissing] = useState(0);

  async function send(event: SyntheticEvent) {
    event.preventDefault();
    if (pending) return;
    if (to === '') {
      setMissing((times) => times + 1);
      return;
    }
    setMissing(0);
    setPending(true);
    setProblem(null);
    try {
      const { recordType, recordId } = record;
      await callApi(handOnRecord, { body: { recordType, recordId, toMemberId: to } });
      const name = members.find(({ membershipId }) => membershipId === to)?.name;
      onDone(`${record.reference} is now with ${name ?? 'the person you chose'}.`);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? messages.serviceFailed);
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Give ${record.reference} to someone`}
      description="They can open it from now on. You are not shown what is in it, and this is recorded."
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            aria-disabled={pending || undefined}
          >
            Give it to them
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          void send(event);
        }}
        className="flex flex-col gap-4"
      >
        <ErrorSummary
          key={missing}
          errors={missing > 0 ? [{ fieldId: 'to', message: MISSING }] : []}
        />
        {problem !== null && (
          <Notice tone="danger" title="It was not given to them">
            {problem}
          </Notice>
        )}
        <FormField id="to" label="Who should have it?" {...(missing > 0 && { error: MISSING })}>
          <Select
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
            }}
          >
            <option value="">Choose one</option>
            {members.map(({ membershipId, name }) => (
              <option key={membershipId} value={membershipId}>
                {name ?? 'Someone with no name yet'}
              </option>
            ))}
          </Select>
        </FormField>
      </form>
    </Dialog>
  );
}

function Unreachable() {
  const { state, retry } = useLoad(loadUnreached);
  const [asked, setAsked] = useState<UnreachedRecord | null>(null);
  const [said, setSaid] = useState('');
  const columns: readonly Column<UnreachedRecord>[] = [
    { key: 'reference', header: 'Reference', rowHeader: true, cell: (row) => row.reference },
    { key: 'kind', header: 'Kind of record', cell: (row) => recordKind(row.recordType) },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (row) => (
        <Button
          variant="quiet"
          onClick={() => {
            setAsked(row);
          }}
        >
          Give to someone <span className="sr-only">for {row.reference}</span>
        </Button>
      ),
    },
  ];
  return (
    <Section title="Records nobody can open">
      <p role="status" className={said === '' ? 'sr-only' : 'text-body text-ink'}>
        {said}
      </p>
      <WhenLoaded state={state} label="Loading records nobody can open" retry={retry}>
        {({ records, members }) =>
          records.length === 0 ? (
            <p className={quiet}>
              None. A record shows here when everyone on it has left, been suspended or changed
              role.
            </p>
          ) : (
            <>
              <p className={quiet}>
                Everyone on these has left, been suspended or changed role. Give each one to
                somebody, so that the work on it goes on.
              </p>
              <DataTable
                caption="Restricted records with nobody on them"
                captionHidden
                columns={columns}
                rows={records}
                rowKey={(row) => row.recordId}
              />
              {asked !== null && (
                <HandOnDialog
                  record={asked}
                  members={members}
                  onDone={(words) => {
                    setSaid(words);
                    setAsked(null);
                    retry();
                  }}
                  onClose={() => {
                    setAsked(null);
                  }}
                />
              )}
            </>
          )
        }
      </WhenLoaded>
    </Section>
  );
}

function Mine() {
  const { state, retry } = useLoad(loadGrants);
  return (
    <Section title="Open for you now">
      <WhenLoaded state={state} label="Loading your emergency access" retry={retry}>
        {(grants) =>
          grants.length === 0 ? (
            <p className={quiet}>
              No emergency access is open. When you cannot reach a record and it cannot wait, you
              can open it for an hour from the tool it is in. You give a reason, administrators are
              told at once, and somebody else checks it.
            </p>
          ) : (
            <GrantsTable grants={grants} />
          )
        }
      </WhenLoaded>
    </Section>
  );
}

function Cannot() {
  return (
    <>
      <PageHeading>Emergency access</PageHeading>
      <EmptyState title="You cannot open records in an emergency">
        <p>Ask an administrator at your organisation if you need this.</p>
      </EmptyState>
    </>
  );
}

/** What the caller has open, and what waits for them to check. */
export default function EmergencyAccessPage() {
  const uses = useCan('platform.break_glass.use');
  const checks = useCan('platform.break_glass.review');
  return (
    <div className="flex flex-col gap-stack">
      {uses || checks ? (
        <>
          <PageHeader
            title="Emergency access"
            description="A restricted record can be opened for one hour by somebody who is not on it, when it cannot wait. Every time is recorded, and somebody else checks why."
          />
          {checks && <Waiting />}
          {uses && <Mine />}
          {checks && <Unreachable />}
        </>
      ) : (
        <Cannot />
      )}
    </div>
  );
}
