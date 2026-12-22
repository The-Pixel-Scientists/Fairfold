// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Checkbox,
  DataTable,
  FormDialog,
  FormField,
  Panel,
  Select,
  Tag,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  MAX_WORDS,
  phaseLabels,
  phases,
  wordListLabels,
  wordLists,
} from '../../contracts/index.ts';
import type {
  Activity,
  Category,
  DcaSettings,
  Phase,
  Stage,
  Word,
  WordList,
} from '../../contracts/index.ts';
import { ChoiceField, TextField } from '../fields.tsx';
import { saveSettings } from '../loaders.ts';
import { phaseTones } from '../words.ts';
import { keyFor } from './shared.ts';
import type { SettingsPartProps } from './shared.ts';

/** A word with whatever its list adds to it. */
type AnyWord = Word &
  Partial<Pick<Stage, 'phase'> & Pick<Category, 'support'> & Pick<Activity, 'description'>>;

const hints: Record<WordList, string> = {
  kinds: 'What sort of work a project is.',
  stages:
    'How far a project has got. Each stage falls before, during or after the work, which is what its colour goes by.',
  teamRoles: 'What a member of staff does on a project.',
  partnerRoles: 'What an organisation or a person outside yours does on a project.',
  costCategories:
    'What a budget, a cost or a contract is for. Mark the ones the charities SORP calls support costs, and the report on charitable activities counts them there.',
  activities:
    'The headings your annual report uses for your work. Projects and grant programmes are both placed under them, so one report shows the two side by side.',
  supportKinds: 'The ways you help a grantee beside its money.',
};

const withList = (settings: DcaSettings, list: WordList, words: readonly AnyWord[]): DcaSettings =>
  // The words keep the shape they were read in; the server checks the list again.
  ({ ...settings, words: { ...settings.words, [list]: words } });

function WordDialog({
  settings,
  list,
  word,
  onClose,
  onSaved,
}: {
  settings: DcaSettings;
  list: WordList;
  word: AnyWord | null;
  onClose: () => void;
  onSaved: (settings: DcaSettings) => void;
}) {
  const words: readonly AnyWord[] = settings.words[list];
  const [label, setLabel] = useState(word?.label ?? '');
  const [phase, setPhase] = useState<Phase>(word?.phase ?? 'during');
  const [support, setSupport] = useState(word?.support ?? false);
  const [description, setDescription] = useState(word?.description ?? '');
  const at = word === null ? words.length : words.indexOf(word);
  const field = (name: string) => `words.${list}.${String(at)}.${name}`;
  const form = useSubmit([field('label'), field('phase'), field('description')], async () => {
    const saved: AnyWord = {
      key:
        word?.key ??
        keyFor(
          label,
          words.map((each) => each.key),
        ),
      label,
      archived: word?.archived ?? false,
      ...(list === 'stages' ? { phase } : {}),
      ...(list === 'costCategories' ? { support } : {}),
      ...(list === 'activities' ? { description } : {}),
    };
    onSaved(
      await saveSettings(
        withList(
          settings,
          list,
          word === null ? [...words, saved] : words.map((each) => (each === word ? saved : each)),
        ),
      ),
    );
  });
  return (
    <FormDialog
      title={
        word === null ? `Add to ${wordListLabels[list].toLowerCase()}` : `Change ${word.label}`
      }
      submit={word === null ? 'Add' : 'Save'}
      form={form}
      onClose={onClose}
    >
      <TextField form={form} id={field('label')} label="Name" value={label} onChange={setLabel} />
      {list === 'stages' && (
        <ChoiceField
          form={form}
          id={field('phase')}
          label="When it falls"
          value={phase}
          onChange={(value) => {
            setPhase(value as Phase);
          }}
          options={phases.map((each) => ({ value: each, label: phaseLabels[each] }))}
        />
      )}
      {list === 'costCategories' && (
        <div>
          <Checkbox
            id={field('support')}
            label="A support cost, such as management, finance or governance"
            checked={support}
            onCheckedChange={setSupport}
          />
        </div>
      )}
      {list === 'activities' && (
        <TextField
          form={form}
          id={field('description')}
          label="What it covers"
          optional
          rows={3}
          value={description}
          onChange={setDescription}
        />
      )}
    </FormDialog>
  );
}

/** The organisation's own words, a list at a time. */
export function WordLists({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const [list, setList] = useState<WordList>('activities');
  const [open, setOpen] = useState<AnyWord | 'new' | null>(null);
  const words: readonly AnyWord[] = settings.words[list];
  const save = (next: readonly AnyWord[], said: string) =>
    void action.run(
      () => saveSettings(withList(settings, list, next)),
      (saved) => {
        onSaved(saved);
        return said;
      },
    );
  const columns: readonly Column<AnyWord>[] = [
    {
      key: 'label',
      header: 'Name',
      rowHeader: true,
      cell: (word) => (
        <span className="block min-w-48 whitespace-normal">
          {word.label} {word.archived && <Tag tone="neutral">Archived</Tag>}
          {word.description !== undefined && word.description !== '' && (
            <span className="block text-sm font-normal text-muted">{word.description}</span>
          )}
        </span>
      ),
    },
    ...(list === 'stages'
      ? [
          {
            key: 'phase',
            header: 'When it falls',
            cell: ({ phase = 'during' }: AnyWord) => (
              <Tag tone={phaseTones[phase]}>{phaseLabels[phase]}</Tag>
            ),
          },
        ]
      : []),
    ...(list === 'costCategories'
      ? [
          {
            key: 'support',
            header: 'In the report',
            cell: (word: AnyWord) => (word.support === true ? 'Support cost' : 'Own work'),
          },
        ]
      : []),
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (word: AnyWord) => {
              const at = words.indexOf(word);
              return (
                <span className="flex flex-wrap gap-1">
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen(word);
                    }}
                  >
                    Change<span className="sr-only"> {word.label}</span>
                  </Button>
                  {at > 0 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        save(
                          words.toSpliced(at, 1).toSpliced(at - 1, 0, word),
                          `${word.label} moved up.`,
                        );
                      }}
                    >
                      Move up<span className="sr-only"> {word.label}</span>
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    onClick={() => {
                      save(
                        words.map((each) =>
                          each === word ? { ...word, archived: !word.archived } : each,
                        ),
                        word.archived
                          ? `${word.label} can be chosen again.`
                          : `${word.label} archived. Records that have it keep it.`,
                      );
                    }}
                  >
                    {word.archived ? 'Bring back' : 'Archive'}
                    <span className="sr-only"> {word.label}</span>
                  </Button>
                </span>
              );
            },
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Your words"
      actions={
        canManage &&
        words.length < MAX_WORDS && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add to this list
          </Button>
        )
      }
    >
      <FormField id="word-list" label="List" hint={hints[list]} className="max-w-prose">
        <Select
          value={list}
          onChange={(event) => {
            setList(event.currentTarget.value as WordList);
          }}
        >
          {wordLists.map((each) => (
            <option key={each} value={each}>
              {wordListLabels[each]}
            </option>
          ))}
        </Select>
      </FormField>
      <DataTable
        caption={wordListLabels[list]}
        captionHidden
        columns={columns}
        rows={words}
        rowKey={(word) => word.key}
      />
      {open !== null && (
        <WordDialog
          settings={settings}
          list={list}
          word={open === 'new' ? null : open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say(`${wordListLabels[list]} saved.`);
          }}
        />
      )}
    </Panel>
  );
}
