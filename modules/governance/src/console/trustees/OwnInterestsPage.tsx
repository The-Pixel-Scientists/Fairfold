// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the member has declared about themselves (#394). A reviewer sees here
// what the check on their reviews reads, and says once a year it is right.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  Notice,
  PageHeader,
  Tag,
  useAnnounce,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  confirmOwnInterests,
  declareOwnInterest,
  endOwnInterest,
  getOwnInterests,
  suggestedInterestNatures,
} from '../../contracts/index.ts';
import type { OwnInterests } from '../../contracts/index.ts';
import { FormDialog, Gate, RemoveDialog, RowButton } from '../Page.tsx';
import { GOVERNANCE_PATH } from '../paths.ts';
import { naming, topField } from '../problems.ts';
import { TextArea, TextBox } from '../registers/parts.tsx';
import { SectionNav } from '../SectionNav.tsx';
import { formatDay } from '../words.ts';

type Row = OwnInterests['interests'][number];

const load = () => call(getOwnInterests, {});

function DeclareDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (interests: OwnInterests) => void;
}) {
  const [nature, setNature] = useState('');
  const [summary, setSummary] = useState('');
  const form = useSubmit(
    ['nature', 'summary'],
    naming(topField, async () => {
      onSaved(await call(declareOwnInterest, { body: { nature, summary } }));
    }),
  );
  return (
    <FormDialog
      title="Declare an interest"
      description="Whoever keeps the register of interests will see this, and links it to the organisation's record."
      submit="Declare it"
      form={form}
      onClose={onClose}
    >
      <TextBox
        form={form}
        id="nature"
        label="Kind of interest"
        hint="Choose a suggestion or use your own word."
        suggestions={suggestedInterestNatures}
        value={nature}
        onChange={setNature}
      />
      <TextArea
        form={form}
        id="summary"
        label="What the interest is"
        hint="Name the organisation and what you do there."
        value={summary}
        onChange={setSummary}
      />
    </FormDialog>
  );
}

function Interests({ initial }: { initial: OwnInterests }) {
  const [held, setHeld] = useState(initial);
  const [open, setOpen] = useState<'new' | { end: Row } | null>(null);
  const [status, setStatus] = useState('');
  const close = () => {
    setOpen(null);
  };
  const saved = (next: OwnInterests, said: string) => {
    setHeld(next);
    setStatus(said);
    close();
  };
  const announce = useAnnounce();
  // The notice below turns green and says "Confirmed on" the day, so a second green notice
  // above it would say the same thing twice. A screen reader is told instead.
  const confirm = useSubmit([], async () => {
    saved(await call(confirmOwnInterests, {}), '');
    announce('Confirmed. Thank you.');
  });
  const due = held.dueOn === null || held.dueOn <= held.today;
  const current = held.interests.filter((row) => row.endedOn === null || row.endedOn > held.today);

  const columns: readonly Column<Row>[] = [
    {
      key: 'nature',
      header: 'Kind',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-64 min-w-24 wrap-anywhere whitespace-normal">
          {row.nature}
        </span>
      ),
    },
    {
      key: 'summary',
      header: 'Interest',
      cell: (row) => (
        <span className="block min-w-48 max-w-96 whitespace-pre-line">
          {row.organisationName !== null && (
            <span className="block font-semibold">{row.organisationName}</span>
          )}
          {row.summary}
        </span>
      ),
    },
    { key: 'declared', header: 'Declared', cell: (row) => formatDay(row.declaredOn) },
    {
      key: 'ended',
      header: 'Ended',
      cell: (row) =>
        row.endedOn === null ? <Tag tone="info">Still holds</Tag> : formatDay(row.endedOn),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      cell: (row) =>
        row.endedOn === null && (
          <RowButton
            label="End"
            target={`${row.organisationName ?? row.summary}, ${row.nature}`}
            onClick={() => {
              setOpen({ end: row });
            }}
          />
        ),
    },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Governance', to: GOVERNANCE_PATH }, { label: 'My interests' }]}
        title="My interests"
        description="Jobs, trusteeships, relationships and money that could bear on a decision here. They are checked when someone asks you to review an application."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setOpen('new');
            }}
          >
            Declare an interest
          </Button>
        }
      >
        <SectionNav />
      </PageHeader>
      <div role="status" className="empty:hidden">
        {status !== '' && <Notice tone="success" title={status} />}
      </div>
      <Notice
        tone={due ? 'warning' : 'success'}
        title={
          held.confirmedOn === null
            ? 'You have not confirmed your interests yet'
            : due
              ? 'It is time to confirm your interests again'
              : `Confirmed on ${formatDay(held.confirmedOn)}`
        }
        action={
          <form noValidate onSubmit={confirm.onSubmit}>
            <Button
              type="submit"
              variant={due ? 'primary' : 'secondary'}
              aria-disabled={confirm.pending || undefined}
            >
              {current.length === 0 ? 'Confirm I have none' : 'Confirm these are right'}
            </Button>
          </form>
        }
      >
        {due
          ? 'Check what is below, add anything missing, then confirm it.'
          : `You will be asked again on ${formatDay(held.dueOn ?? '')}.`}
        {confirm.errors[0] !== undefined && (
          <span role="alert" className="block font-medium text-danger">
            {confirm.errors[0].message}
          </span>
        )}
      </Notice>
      {held.interests.length === 0 ? (
        <EmptyState title="You have declared nothing">
          <p>If that is right, confirm it above. If not, declare each interest you have.</p>
        </EmptyState>
      ) : (
        <DataTable
          caption="Interests you have declared"
          captionHidden
          columns={columns}
          rows={held.interests}
          rowKey={(row) => row.id}
        />
      )}
      {open === 'new' && (
        <DeclareDialog
          onClose={close}
          onSaved={(next) => {
            saved(next, 'Your interest is on the register.');
          }}
        />
      )}
      {open !== null && open !== 'new' && (
        <RemoveDialog
          title="End this interest?"
          description="It stays on the register with today as the day it ended, so earlier decisions still make sense."
          submit="End interest"
          tone="primary"
          onClose={close}
          action={async () => {
            saved(
              await call(endOwnInterest, { params: { interestId: open.end.id } }),
              'That interest has ended.',
            );
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(load);
  return (
    <WhenLoaded state={state} label="Loading your interests" retry={retry}>
      {(interests) => <Interests initial={interests} />}
    </WhenLoaded>
  );
}

export default function OwnInterestsPage() {
  return (
    <Gate permission="governance.interests.declare" title="My interests">
      <Loaded />
    </Gate>
  );
}
