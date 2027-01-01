// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  FormField,
  Input,
  PageHeader,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addDocumentKind, updateDocumentKind } from '../contracts/index.ts';
import type { DocumentKind } from '../contracts/index.ts';
import { loadKinds } from './loaders.ts';
import { FormDialog, Gate, None, RowButton, Said } from './Page.tsx';
import { PASSPORT_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { SectionNav } from './SectionNav.tsx';
import { count } from './words.ts';

/** A whole number, or one the API refuses beside its box. */
const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : 0);

function KindDialog({
  kind,
  onClose,
  onSaved,
}: {
  kind?: DocumentKind;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const [draft, setDraft] = useState({
    name: kind?.name ?? '',
    guidance: kind?.guidance ?? '',
    needed: kind?.needed ?? false,
    lasts: String(kind?.lastsMonths ?? ''),
    remind: String(kind?.remindDays ?? 30),
    archived: kind?.archived ?? false,
  });
  const opened = useOpened(kind);
  const form = useSubmit(
    ['name', 'guidance', 'lastsMonths', 'remindDays'],
    naming(topField, async () => {
      const body = {
        name: draft.name,
        guidance: draft.guidance,
        needed: draft.needed,
        lastsMonths: draft.lasts.trim() === '' ? null : whole(draft.lasts),
        remindDays: whole(draft.remind),
      };
      await (kind === undefined
        ? call(addDocumentKind, { body })
        : opened((options) =>
            call(
              updateDocumentKind,
              { params: { kindId: kind.id }, body: { ...body, archived: draft.archived } },
              options,
            ),
          ));
      onSaved(kind === undefined ? 'Kind added.' : 'Kind saved.');
    }),
  );
  return (
    <FormDialog
      title={kind === undefined ? 'Add a kind of document' : `Edit ${kind.name}`}
      submit="Save kind"
      form={form}
      onClose={onClose}
    >
      <FormField id="name" label="Name" error={form.errorFor('name')}>
        <Input
          value={draft.name}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, name: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="guidance"
        label="Guidance"
        hint="Shown to whoever adds one, such as who must approve it."
        optional
        error={form.errorFor('guidance')}
      >
        <Textarea
          rows={3}
          value={draft.guidance}
          onChange={(event) => {
            setDraft({ ...draft, guidance: event.currentTarget.value });
          }}
        />
      </FormField>
      <Checkbox
        label="Funders usually ask for one, so remind us while there is none"
        checked={draft.needed}
        onCheckedChange={(needed) => {
          setDraft({ ...draft, needed });
        }}
      />
      <FormField
        id="lastsMonths"
        label="How many months one usually lasts"
        hint="Leave it empty if it has no usual last day."
        optional
        error={form.errorFor('lastsMonths')}
      >
        <Input
          className="max-w-24"
          inputMode="numeric"
          autoComplete="off"
          value={draft.lasts}
          onChange={(event) => {
            setDraft({ ...draft, lasts: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="remindDays"
        label="How many days before the last day to remind you"
        error={form.errorFor('remindDays')}
      >
        <Input
          className="max-w-24"
          inputMode="numeric"
          autoComplete="off"
          value={draft.remind}
          onChange={(event) => {
            setDraft({ ...draft, remind: event.currentTarget.value });
          }}
        />
      </FormField>
      {kind !== undefined && (
        <Checkbox
          label="No longer in use, so nobody can choose it for a document"
          checked={draft.archived}
          onCheckedChange={(archived) => {
            setDraft({ ...draft, archived });
          }}
        />
      )}
    </FormDialog>
  );
}

function Page() {
  const { state, retry } = useLoad(loadKinds);
  const manage = useCan('passport.settings.manage');
  const [editing, setEditing] = useState<{ kind?: DocumentKind } | null>(null);
  const [notice, setNotice] = useState('');
  const columns: readonly Column<DocumentKind>[] = [
    {
      key: 'name',
      header: 'Kind',
      rowHeader: true,
      cell: (row) => (
        <span className="flex max-w-96 min-w-48 flex-col gap-1 wrap-anywhere whitespace-normal">
          <span className="flex flex-wrap items-center gap-2">
            {row.name}
            {row.archived && <Tag>No longer in use</Tag>}
          </span>
          {row.guidance !== null && (
            <span className="text-sm font-normal text-muted">{row.guidance}</span>
          )}
        </span>
      ),
    },
    { key: 'needed', header: 'Usually asked for', cell: (row) => (row.needed ? 'Yes' : 'No') },
    {
      key: 'lasts',
      header: 'Lasts',
      cell: (row) =>
        row.lastsMonths === null ? (
          <None words="No usual last day" />
        ) : (
          count(row.lastsMonths, 'month')
        ),
    },
    {
      key: 'remind',
      header: 'Reminder',
      cell: (row) => `${count(row.remindDays, 'day')} before`,
    },
    ...(manage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (row: DocumentKind) => (
              <RowButton
                about={row.name}
                onClick={() => {
                  setEditing({ kind: row });
                }}
              >
                Edit
              </RowButton>
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        title="Kinds of document"
        description="What your organisation keeps, in your own words, with how long each lasts and when to remind you. Reminders go by email to everyone who keeps the profile."
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Kinds of document' },
        ]}
        actions={
          manage && (
            <Button
              variant="primary"
              onClick={() => {
                setEditing({});
              }}
            >
              Add a kind
            </Button>
          )
        }
      >
        <SectionNav />
      </PageHeader>
      <Said notice={notice} problem="" />
      <WhenLoaded state={state} label="Loading kinds of document" retry={retry}>
        {({ kinds }) => (
          <DataTable
            caption="Kinds of document"
            captionHidden
            columns={columns}
            rows={kinds}
            rowKey={(row) => row.id}
            empty="None yet. Starting a profile adds the usual ones."
          />
        )}
      </WhenLoaded>
      {editing !== null && (
        <KindDialog
          {...editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={(words) => {
            setEditing(null);
            setNotice(words);
            retry();
          }}
        />
      )}
    </>
  );
}

export default function KindsPage() {
  return (
    <Gate permission="passport.profile.read" title="Kinds of document">
      <Page />
    </Gate>
  );
}
