// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ConfirmButton,
  DataTable,
  FormDialog,
  keyFor,
  Panel,
  refuse,
  TextField,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  fundraisingMessages,
  isReceipt,
  letterPlaceholders,
  MAX_LETTERS,
} from '../../contracts/index.ts';
import type { SavedFundraisingSettings, LetterTemplate } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import type { SettingsPartProps } from './shared.ts';

function LetterDialog({
  settings,
  letter,
  onClose,
  onSaved,
}: {
  settings: SavedFundraisingSettings;
  letter: LetterTemplate | null;
  onClose: () => void;
  onSaved: (settings: SavedFundraisingSettings) => void;
}) {
  const { letters } = settings;
  const [name, setName] = useState(letter?.name ?? '');
  const [subject, setSubject] = useState(letter?.subject ?? '');
  const [body, setBody] = useState(letter?.body ?? '');
  const at = letter === null ? letters.length : letters.indexOf(letter);
  const field = (part: string) => `letters.${String(at)}.${part}`;
  const form = useSubmit([field('name'), field('subject'), field('body')], async () => {
    const key =
      letter?.key ??
      keyFor(
        name,
        letters.map((each) => each.key),
      );
    const saved: LetterTemplate = { key, name, subject, body };
    if (key === settings.receipts.templateKey && !isReceipt(saved)) {
      refuse(field('body'), fundraisingMessages.receiptLetter);
    }
    onSaved(
      await saveSettings(settings, {
        letters:
          letter === null
            ? [...letters, saved]
            : letters.map((each) => (each === letter ? saved : each)),
      }),
    );
  });
  return (
    <FormDialog
      title={letter === null ? 'Add a letter' : `Change ${letter.name}`}
      submit={letter === null ? 'Add letter' : 'Save letter'}
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id={field('name')}
        label="Name"
        hint="For your colleagues, when they choose which letter to send."
        value={name}
        onChange={setName}
      />
      <TextField
        form={form}
        id={field('subject')}
        label="Subject"
        value={subject}
        onChange={setSubject}
      />
      <TextField
        form={form}
        id={field('body')}
        label="Letter"
        rows={14}
        value={body}
        onChange={setBody}
      />
      <div className="text-sm text-muted">
        <p>These are filled in for each donor:</p>
        <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
          {Object.entries(letterPlaceholders).map(([placeholder, meaning]) => (
            <li key={placeholder}>
              <code>{`{{${placeholder}}}`}</code> {meaning}
            </li>
          ))}
        </ul>
      </div>
    </FormDialog>
  );
}

/** The thank-you letters a member starts from. */
export function Letters({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const [open, setOpen] = useState<LetterTemplate | 'new' | null>(null);
  const { letters } = settings;
  const columns: readonly Column<LetterTemplate>[] = [
    { key: 'name', header: 'Letter', rowHeader: true, cell: (letter) => letter.name },
    {
      key: 'subject',
      header: 'Subject',
      cell: (letter) => (
        <span className="block min-w-40 wrap-anywhere whitespace-normal">{letter.subject}</span>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (letter: LetterTemplate) => (
              <span className="flex flex-wrap gap-1">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen(letter);
                  }}
                >
                  Change<span className="sr-only"> {letter.name}</span>
                </Button>
                {letters.length > 1 && letter.key !== settings.receipts.templateKey && (
                  <ConfirmButton
                    label="Take out"
                    about={letter.name}
                    title={`Take out ${letter.name}?`}
                    detail="Letters already written from it stay as they are."
                    submit="Take out letter"
                    action={() =>
                      saveSettings(settings, {
                        letters: letters.filter((each) => each !== letter),
                      })
                    }
                    onDone={(saved) => {
                      onSaved(saved);
                      action.say(`${letter.name} taken out.`);
                    }}
                  />
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Thank-you letters"
      actions={
        canManage &&
        letters.length < MAX_LETTERS && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a letter
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        Whoever sends one starts from these and can change it for that donor.
      </p>
      <DataTable
        caption="The letters, and what each is about"
        captionHidden
        columns={columns}
        rows={letters}
        rowKey={(letter) => letter.key}
      />
      {open !== null && (
        <LetterDialog
          settings={settings}
          letter={open === 'new' ? null : open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say('Letter saved.');
          }}
        />
      )}
    </Panel>
  );
}
