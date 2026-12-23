// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every contact with the person, newest first. A note is never changed: a
// mistake is put right by a second note that says which one it corrects.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  EmptyState,
  LongText,
  Panel,
  Tag,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  addCaseNote,
  caseMessages,
  getCase,
  isLive,
  listCaseNotes,
} from '../../contracts/index.ts';
import type { CaseNote, NotePage } from '../../contracts/index.ts';
import { lastField, naming, refuse, wholeOrNull } from '../forms.ts';
import { FormDialog, LongBox, nameOf, RowButton, SelectBox, TextBox, useMore } from '../Page.tsx';
import { instantIn, localAt } from '../times.ts';
import { counted, formatMoment, labelOf, offered } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

const loadNotes = (caseId: string) => call(listCaseNotes, { params: { caseId }, query: {} });

function NoteDialog({
  record,
  choices,
  corrects,
  onClose,
  onSaved,
}: PartProps & {
  corrects: CaseNote | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const zone = useTenantTimeZone();
  const [now] = useState(() => localAt(zone));
  const [kind, setKind] = useState(corrects?.kind ?? '');
  const [happenedAt, setHappenedAt] = useState(
    corrects === null ? now : localAt(zone, new Date(corrects.happenedAt)),
  );
  const [minutes, setMinutes] = useState(corrects?.minutes?.toString() ?? '');
  const [body, setBody] = useState(corrects?.body ?? '');
  const [withClient, setWithClient] = useState(corrects?.withClient ?? true);
  const [namesOthers, setNamesOthers] = useState(corrects?.namesOthers ?? false);
  const form = useSubmit(
    ['kind', 'happenedAt', 'minutes', 'body'],
    naming(lastField, async () => {
      const at = instantIn(happenedAt, zone);
      if (at === null) {
        refuse([{ field: 'body.happenedAt', message: caseMessages.happenedAt }]);
      }
      await call(addCaseNote, {
        params: { caseId: record.id },
        body: {
          kind,
          happenedAt: at ?? '',
          minutes: wholeOrNull(minutes),
          body,
          withClient,
          namesOthers,
          correctsId: corrects?.id ?? null,
        },
      });
      await onSaved();
    }),
  );
  return (
    <FormDialog
      title={corrects === null ? 'Add a note' : 'Correct a note'}
      description={
        corrects === null
          ? 'Write what happened and what was agreed, as you would if they were reading it. They can ask to.'
          : 'The first note stays on the case, marked as corrected.'
      }
      submit="Save note"
      form={form}
      onClose={onClose}
    >
      <div className="grid items-end gap-4 sm:grid-cols-3">
        <SelectBox
          id="kind"
          label="Kind of contact"
          value={kind}
          none="Choose one"
          options={offered(choices.lists, 'contactKinds', corrects?.kind).map(
            ({ code, label }) => ({ value: code, label }),
          )}
          error={form.errorFor('kind')}
          onChange={setKind}
        />
        <TextBox
          id="happenedAt"
          label="When"
          type="datetime-local"
          max={now}
          value={happenedAt}
          error={form.errorFor('happenedAt')}
          onChange={setHappenedAt}
        />
        <TextBox
          id="minutes"
          label="Minutes"
          optional
          inputMode="numeric"
          value={minutes}
          error={form.errorFor('minutes')}
          onChange={setMinutes}
        />
      </div>
      <LongBox
        id="body"
        label="Note"
        rows={10}
        value={body}
        error={form.errorFor('body')}
        onChange={setBody}
      />
      <div className="flex flex-col items-start">
        <Checkbox
          label="They were part of this contact"
          checked={withClient}
          onCheckedChange={setWithClient}
        />
        <Checkbox
          label="It says something about someone else"
          checked={namesOthers}
          onCheckedChange={setNamesOthers}
        />
      </div>
    </FormDialog>
  );
}

function Note({
  note,
  lists,
  onCorrect,
}: {
  note: CaseNote;
  lists: PartProps['choices']['lists'];
  onCorrect: (() => void) | null;
}) {
  const zone = useTenantTimeZone();
  const corrected = note.correctedById !== null;
  return (
    <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex flex-wrap items-center gap-2 font-semibold text-ink">
          {labelOf(lists, 'contactKinds', note.kind)}
          <span className="font-normal text-muted">
            {formatMoment(note.happenedAt, zone)}
            {note.minutes !== null && `, ${counted(note.minutes, 'minute', 'minutes')}`}
          </span>
          {corrected && <Tag tone="warning">Corrected by a later note</Tag>}
          {note.correctsId !== null && <Tag tone="info">Corrects an earlier note</Tag>}
          {!note.withClient && <Tag>Without them</Tag>}
          {note.namesOthers && <Tag>About someone else too</Tag>}
        </h2>
        {onCorrect !== null && !corrected && (
          <RowButton
            label="Correct"
            target={`the note of ${formatMoment(note.happenedAt, zone)}`}
            onClick={onCorrect}
          />
        )}
      </div>
      <LongText
        lines={8}
        label={`the note of ${formatMoment(note.happenedAt, zone)}`}
        className={corrected ? 'text-muted' : 'text-ink'}
      >
        {note.body}
      </LongText>
      <p className="text-sm text-muted">{`${nameOf(note.writtenBy)}, written ${formatMoment(note.writtenAt, zone)}`}</p>
    </li>
  );
}

function List({
  first,
  part,
  onCorrect,
}: {
  first: NotePage;
  part: PartProps;
  onCorrect: ((note: CaseNote) => void) | null;
}) {
  const { rows, pager } = useMore(
    { rows: first.notes, next: first.nextCursor },
    async (cursor) => {
      const page = await call(listCaseNotes, {
        params: { caseId: part.record.id },
        query: { cursor },
      });
      return { rows: page.notes, next: page.nextCursor };
    },
    'Show older notes',
  );
  return (
    <Panel>
      <ul role="list" className="flex flex-col divide-y divide-divider">
        {rows.map((note) => (
          <Note
            key={note.id}
            note={note}
            lists={part.choices.lists}
            onCorrect={
              onCorrect === null
                ? null
                : () => {
                    onCorrect(note);
                  }
            }
          />
        ))}
      </ul>
      {pager}
    </Panel>
  );
}

export function Notes(part: PartProps) {
  const { record, onChanged } = part;
  const { state, retry } = useLoad(loadNotes, record.id);
  const [asked, setAsked] = useState<{ corrects: CaseNote | null } | null>(null);
  const may = record.can.work && isLive(record.state);
  return (
    <div className="flex flex-col gap-4">
      {may && (
        <div>
          <Button
            variant="primary"
            onClick={() => {
              setAsked({ corrects: null });
            }}
          >
            Add a note
          </Button>
        </div>
      )}
      <WhenLoaded state={state} label="Loading notes" retry={retry}>
        {(page) =>
          page.notes.length === 0 ? (
            <EmptyState title="No notes yet">
              <p>Write one each time you speak to them, or to someone else about them.</p>
            </EmptyState>
          ) : (
            <List
              key={page.notes[0]?.id}
              first={page}
              part={part}
              onCorrect={
                may
                  ? (note) => {
                      setAsked({ corrects: note });
                    }
                  : null
              }
            />
          )
        }
      </WhenLoaded>
      {asked !== null && (
        <NoteDialog
          {...part}
          corrects={asked.corrects}
          onClose={() => {
            setAsked(null);
          }}
          onSaved={async () => {
            onChanged(await call(getCase, { params: { caseId: record.id } }));
            setAsked(null);
            retry();
          }}
        />
      )}
    </div>
  );
}
