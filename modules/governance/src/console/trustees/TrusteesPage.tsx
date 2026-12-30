// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who sits on a group and can open the trustees' pages in the portal (#394).
// Access is asked for person by person: an email address on a record never
// opens anything by itself.

import { call } from '@pixel-scientists/domain/api';
import {
  DataTable,
  EmptyState,
  Notice,
  PageHeader,
  Stats,
  Tag,
  useLoad,
  useSubmit,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { useState } from 'react';

import { endTrusteeAccess, inviteTrustee, listTrusteeAccess } from '../../contracts/index.ts';
import type { TrusteeAccessList, TrusteeAccessStatus } from '../../contracts/index.ts';
import { FormDialog, Gate, RemoveDialog, RowButton } from '../Page.tsx';
import { GOVERNANCE_PATH } from '../paths.ts';
import { naming, topField } from '../problems.ts';
import { TextBox } from '../registers/parts.tsx';
import { SectionNav } from '../SectionNav.tsx';
import { useStepUp } from '../useStepUp.tsx';
import type { StepUp } from '../useStepUp.tsx';
import { formatDay, personWords } from '../words.ts';

type Person = TrusteeAccessList['people'][number];

const load = () => call(listTrusteeAccess, {});

const statusWords: Readonly<Record<TrusteeAccessStatus, { tone: TagTone; words: string }>> = {
  none: { tone: 'neutral', words: 'No access' },
  invited: { tone: 'info', words: 'Invited' },
  expired: { tone: 'warning', words: 'Invitation ran out' },
  active: { tone: 'success', words: 'Has access' },
};

function InviteDialog({
  person,
  stepUp,
  onClose,
  onSaved,
}: {
  person: Person;
  stepUp: StepUp;
  onClose: () => void;
  onSaved: (list: TrusteeAccessList) => void;
}) {
  const [email, setEmail] = useState(person.email ?? '');
  const form = useSubmit(
    ['email'],
    naming(topField, async () => {
      const list = await stepUp.run(() =>
        call(inviteTrustee, { body: { personId: person.personId, email } }),
      );
      if (list !== null) onSaved(list);
    }),
  );
  // One dialog at a time: this one steps aside while the person confirms it is them.
  if (stepUp.asking) return null;
  return (
    <FormDialog
      title={`Invite ${personWords(person.name)}`}
      description="They get an email with a link that works for 14 days. Once they sign in, they see their groups' meetings, packs, minutes and decisions, the policies they are asked to read, and their own declarations."
      submit="Send invitation"
      form={form}
      onClose={onClose}
    >
      <TextBox
        form={form}
        id="email"
        label="Email address"
        hint="Check it with them. Whoever opens the link gets their access."
        value={email}
        onChange={setEmail}
      />
    </FormDialog>
  );
}

function Access({ initial }: { initial: TrusteeAccessList }) {
  const tenantDay = useTenantDay();
  const [list, setList] = useState(initial);
  const [open, setOpen] = useState<{ invite: Person } | { end: Person } | null>(null);
  const [status, setStatus] = useState('');
  const stepUp = useStepUp();
  const close = () => {
    setOpen(null);
  };
  const saved = (next: TrusteeAccessList, said: string) => {
    setList(next);
    setStatus(said);
    close();
  };
  const count = (...wanted: TrusteeAccessStatus[]) =>
    list.people.filter((person) => wanted.includes(person.status)).length;
  const overdue = list.people.filter((person) => person.confirmationDue).length;

  const columns: readonly Column<Person>[] = [
    { key: 'name', header: 'Name', rowHeader: true, cell: (row) => personWords(row.name) },
    {
      key: 'boards',
      header: 'Sits on',
      cell: (row) => (
        <span className="block min-w-40 max-w-80 wrap-anywhere whitespace-normal">
          {row.boards.map(({ name }) => name).join(', ')}
        </span>
      ),
    },
    {
      key: 'access',
      header: 'Portal access',
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <Tag tone={statusWords[row.status].tone}>{statusWords[row.status].words}</Tag>
          {row.status === 'invited' && row.expiresAt !== null && (
            <span className="text-sm text-muted">
              Runs out {formatDay(tenantDay(row.expiresAt))}
            </span>
          )}
          {row.status === 'active' && row.since !== null && (
            <span className="text-sm text-muted">Since {formatDay(row.since)}</span>
          )}
        </span>
      ),
    },
    {
      key: 'interests',
      header: 'Interests',
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <span>{row.interests === 0 ? 'None declared' : `${String(row.interests)} declared`}</span>
          {row.confirmationDue ? (
            <Tag tone="warning">{row.confirmedOn === null ? 'Not confirmed' : 'Confirm again'}</Tag>
          ) : (
            <span className="text-sm text-muted">Confirmed {formatDay(row.confirmedOn ?? '')}</span>
          )}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      cell: (row) => (
        <span className="flex flex-col items-start">
          {row.status !== 'active' && (
            <RowButton
              label={row.status === 'none' ? 'Invite' : 'Invite again'}
              target={personWords(row.name)}
              onClick={() => {
                setOpen({ invite: row });
              }}
            />
          )}
          {row.accessId !== null && row.status !== 'none' && (
            <RowButton
              label={row.status === 'active' ? 'End access' : 'Cancel invitation'}
              target={personWords(row.name)}
              onClick={() => {
                setOpen({ end: row });
              }}
            />
          )}
        </span>
      ),
    },
  ];

  return (
    <>
      <div role="status" className="empty:hidden">
        {status !== '' && <Notice tone="success" title={status} />}
      </div>
      {list.people.length === 0 ? (
        <EmptyState title="Nobody holds a seat yet">
          <p>Add the members of a board or group first. They then appear here to be invited.</p>
        </EmptyState>
      ) : (
        <>
          <Stats
            label="Trustee access at a glance"
            items={[
              { label: 'People with a seat', value: list.people.length },
              { label: 'Have access', value: count('active') },
              {
                label: 'Invited',
                value: count('invited', 'expired'),
                detail: `${String(count('expired'))} ran out`,
              },
              {
                label: 'Interests to confirm',
                value: overdue,
                detail: 'Not confirmed, or due again',
              },
            ]}
          />
          <DataTable
            caption="People who hold a seat, and their access to the portal"
            captionHidden
            columns={columns}
            rows={list.people}
            rowKey={(row) => row.personId}
          />
        </>
      )}
      {stepUp.dialog}
      {open !== null && 'invite' in open && (
        <InviteDialog
          person={open.invite}
          stepUp={stepUp}
          onClose={close}
          onSaved={(next) => {
            const now = next.people.find(({ personId }) => personId === open.invite.personId);
            saved(
              next,
              now?.status === 'active'
                ? `${personWords(open.invite.name)} already had an account, so they have access now.`
                : `The invitation to ${personWords(open.invite.name)} is on its way.`,
            );
          }}
        />
      )}
      {open !== null && 'end' in open && (
        <RemoveDialog
          title={
            open.end.status === 'active'
              ? `End ${personWords(open.end.name)}'s access?`
              : `Cancel the invitation to ${personWords(open.end.name)}?`
          }
          description="They keep their seat and everything on record about them. You can invite them again."
          submit={open.end.status === 'active' ? 'End access' : 'Cancel invitation'}
          onClose={close}
          paused={stepUp.asking}
          action={async () => {
            const accessId = open.end.accessId ?? '';
            const next = await stepUp.run(() => call(endTrusteeAccess, { params: { accessId } }));
            if (next !== null) saved(next, 'Done.');
          }}
        />
      )}
    </>
  );
}

function Trustees() {
  const { state, retry } = useLoad(load);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'Trustee access' }]}
        title="Trustee access"
        description="Everyone who holds a seat, whether they can open the trustees' pages in the portal, and whether they have confirmed their interests."
      >
        <SectionNav />
      </PageHeader>
      <WhenLoaded state={state} label="Loading who has access" retry={retry}>
        {(list) => <Access initial={list} />}
      </WhenLoaded>
    </>
  );
}

export default function TrusteesPage() {
  return (
    <Gate permission="governance.trustees.manage" title="Trustee access">
      <Trustees />
    </Gate>
  );
}
