// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ChoiceField,
  DataTable,
  FormDialog,
  FormField,
  keyFor,
  Panel,
  refuse,
  Select,
  Tag,
  TextField,
  useSubmit,
  wholeOf,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  arrivalLabels,
  arrivalOf,
  arrivals,
  askOutcomeLabels,
  askOutcomes,
  fundraisingMessages,
  legacyOutcomeLabels,
  legacyOutcomes,
  MAX_WORDS,
  wordListLabels,
  wordLists,
} from '../../contracts/index.ts';
import type { Arrival, SavedFundraisingSettings, Word, WordList } from '../../contracts/index.ts';
import { saveSettings } from '../loaders.ts';
import type { SettingsPartProps } from './shared.ts';

/** A word with whatever its list adds to it. */
type AnyWord = Word & {
  readonly outcome?: string;
  readonly likelihood?: number;
  readonly arrives?: Arrival;
};

const hints: Record<WordList, string> = {
  campaignKinds: 'What sort of campaign or appeal it is.',
  askKinds: 'What sort of supporter you are asking.',
  askStages:
    'How far an ask has got. Say how likely an ask at each stage usually is, and the pipeline works out what to plan on.',
  legacyStages: 'How far a legacy has got, from the first letter to the last payment.',
  methods:
    'How a gift reaches you. Say how each arrives at the bank, so that cash and cheques wait to be paid in together.',
};

/** What reaching a stage means, for the two lists that have stages. */
const outcomesOf = (list: WordList): Readonly<Record<string, string>> | null =>
  list === 'askStages' ? askOutcomeLabels : list === 'legacyStages' ? legacyOutcomeLabels : null;

const withList = (settings: SavedFundraisingSettings, list: WordList, words: readonly AnyWord[]) =>
  // The words keep the shape they were read in; the server checks the list again.
  ({ words: { ...settings.words, [list]: words } });

function WordDialog({
  settings,
  list,
  word,
  onClose,
  onSaved,
}: {
  settings: SavedFundraisingSettings;
  list: WordList;
  word: AnyWord | null;
  onClose: () => void;
  onSaved: (settings: SavedFundraisingSettings) => void;
}) {
  const words: readonly AnyWord[] = settings.words[list];
  const labels = outcomesOf(list);
  const outcomes: readonly string[] = list === 'askStages' ? askOutcomes : legacyOutcomes;
  const [label, setLabel] = useState(word?.label ?? '');
  const [outcome, setOutcome] = useState(word?.outcome ?? 'open');
  const [likelihood, setLikelihood] = useState(String(word?.likelihood ?? 50));
  const [arrives, setArrives] = useState<string>(word === null ? 'alone' : arrivalOf(word));
  const at = word === null ? words.length : words.indexOf(word);
  const field = (name: string) => `words.${list}.${String(at)}.${name}`;
  const form = useSubmit(
    [field('label'), field('outcome'), field('likelihood'), field('arrives'), `words.${list}`],
    async () => {
      const saved: AnyWord = {
        key:
          word?.key ??
          keyFor(
            label,
            words.map((each) => each.key),
          ),
        label,
        archived: word?.archived ?? false,
        ...(labels === null ? {} : { outcome }),
        ...(list === 'methods' ? { arrives: arrives as Arrival } : {}),
        ...(list === 'askStages'
          ? {
              likelihood:
                wholeOf(field('likelihood'), likelihood, fundraisingMessages.likelihood) ??
                refuse(field('likelihood'), fundraisingMessages.likelihood),
            }
          : {}),
      };
      onSaved(
        await saveSettings(
          settings,
          withList(
            settings,
            list,
            word === null ? [...words, saved] : words.map((each) => (each === word ? saved : each)),
          ),
        ),
      );
    },
  );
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
      {labels !== null && (
        <ChoiceField
          form={form}
          id={field('outcome')}
          label="What reaching it means"
          value={outcome}
          onChange={setOutcome}
          options={outcomes.map((each) => ({ value: each, label: labels[each] ?? each }))}
        />
      )}
      {list === 'methods' && (
        <ChoiceField
          form={form}
          id={field('arrives')}
          label="How it reaches the bank"
          value={arrives}
          onChange={setArrives}
          options={arrivals.map((each) => ({ value: each, label: arrivalLabels[each] }))}
        />
      )}
      {list === 'askStages' && (
        <TextField
          form={form}
          id={field('likelihood')}
          label="How likely an ask here usually is, out of 100"
          hint="Asks already at this stage keep their own."
          numeric
          className="max-w-24"
          value={likelihood}
          onChange={setLikelihood}
        />
      )}
    </FormDialog>
  );
}

/** The organisation's own words, a list at a time. */
export function WordLists({ settings, canManage, action, onSaved }: SettingsPartProps) {
  const [list, setList] = useState<WordList>('campaignKinds');
  const [open, setOpen] = useState<AnyWord | 'new' | null>(null);
  const words: readonly AnyWord[] = settings.words[list];
  const labels = outcomesOf(list);
  const save = (next: readonly AnyWord[], said: string) =>
    void action.run(
      () => saveSettings(settings, withList(settings, list, next)),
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
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {word.label} {word.archived && <Tag tone="neutral">Archived</Tag>}
        </span>
      ),
    },
    ...(labels === null
      ? []
      : [
          {
            key: 'outcome',
            header: 'Means',
            cell: ({ outcome = 'open' }: AnyWord) => labels[outcome] ?? outcome,
          },
        ]),
    ...(list === 'methods'
      ? [
          {
            key: 'arrives',
            header: 'Reaches the bank as',
            cell: (word: AnyWord) => arrivalLabels[arrivalOf(word)],
          },
        ]
      : []),
    ...(list === 'askStages'
      ? [
          {
            key: 'likelihood',
            header: 'Usually likely',
            align: 'end' as const,
            cell: ({ likelihood = 0 }: AnyWord) => `${String(likelihood)}%`,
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
