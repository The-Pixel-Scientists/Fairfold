// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own words: what it calls each role, outcome and status, how
// it speaks of the organisations that apply, and the stages its new rounds
// start with. Every box shows the shipped word as its placeholder; an empty
// box uses it. The page sends everything whole, so emptying a box puts that
// word back to its default. The filter only hides boxes: what they hold is
// still sent.

import {
  MAX_DEFAULT_STAGES,
  MAX_WORD_LENGTH,
  modules,
  wordingCatalogue,
  wordOffered,
  wordingGroups,
  wordingKeys,
  wordingLabel,
  type ModuleId,
  type WordingGroup,
  type WordingKey,
  type WordingSettings,
} from '@pixel-scientists/domain/platform';
import { getWording, updateWording } from '@pixel-scientists/domain/platform/settings';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Textarea,
  asProblem,
  focusElement,
  foldText,
  scrollBehavior,
  useLeaveGuard,
  useSession,
  useSubmit,
} from '@pixel-scientists/ui';
import { keepingOthers } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

type Words = Readonly<Record<WordingKey, string>>;

interface Saved {
  readonly words: readonly { readonly key: WordingKey; readonly text: string }[];
  readonly defaultStages: readonly string[];
  readonly updatedAt?: string | undefined;
}

const loadWording = () => callApi(getWording, {});

const saveWording = keepingOthers<Saved, WordingSettings>({
  load: loadWording,
  input: ({ words, defaultStages }) => ({ words: [...words], defaultStages: [...defaultStages] }),
  send: (body, options) => callApi(updateWording, { body }, options),
});

/** The shipped stages, shown as the placeholder; the server holds the list a new round really gets. */
const SHIPPED_STAGES = 'Intake\nReview\nDecision';

/** A key's box: its id and name, with no dot, so a link or a selector can name it. */
const boxOf = (key: WordingKey): string => key.replaceAll('.', '-');

const FIELDS = [...wordingKeys.map(boxOf), 'defaultStages'] as const;

const STAGES_TITLE = 'Stages for new rounds';

/** A card on the page: a group of words, or the stages new rounds start with. */
type Card = WordingGroup | 'stages';

interface Tool {
  readonly id: ModuleId;
  readonly title: string;
  readonly cards: readonly Card[];
}

/** Every card under the tool its words are for, in the catalogue's order. New rounds are made in Grants. */
const tools: readonly Tool[] = (() => {
  const cards = new Map<ModuleId, Card[]>();
  for (const group of Object.keys(wordingGroups) as WordingGroup[]) {
    const { tool } = wordingGroups[group];
    cards.set(tool, [...(cards.get(tool) ?? []), group]);
  }
  cards.set('grants', [...(cards.get('grants') ?? []), 'stages']);
  return [...cards].map(([id, listed]) => ({
    id,
    title: id === 'platform' ? 'Every tool' : modules[id].label,
    cards: listed,
  }));
})();

const titleOf = (card: Card) => (card === 'stages' ? STAGES_TITLE : wordingGroups[card].title);

const cardId = (card: Card) => `words-${card}`;

interface Shown extends Tool {
  /** The words to show in each card; none in the stages card. */
  readonly words: ReadonlyMap<Card, readonly WordingKey[]>;
}

/**
 * What the filter leaves. A box stays when every word typed is found in its
 * shipped word, its hint or the funder's own word; all of a card's boxes stay
 * when they are found in the names of the card and its tool.
 */
function shownFor(filter: string, words: Words): readonly Shown[] {
  const wanted = foldText(filter).split(/\s+/).filter(Boolean);
  const found = (...texts: readonly (string | undefined)[]) => {
    const text = foldText(texts.join(' '));
    return wanted.every((word) => text.includes(word));
  };
  return tools
    .map((tool) => {
      const kept = new Map<Card, readonly WordingKey[]>();
      for (const card of tool.cards) {
        const whole = found(tool.title, titleOf(card));
        if (card === 'stages') {
          if (whole) kept.set(card, []);
          continue;
        }
        const keys = wordingKeys.filter(
          (key) =>
            wordingCatalogue[key].group === card &&
            wordOffered(key) &&
            (whole || found(wordingCatalogue[key].default, wordingLabel(key), words[key])),
        );
        if (keys.length > 0) kept.set(card, keys);
      }
      return { ...tool, cards: [...kept.keys()], words: kept };
    })
    .filter((tool) => tool.cards.length > 0);
}

/** How many boxes the filter leaves, for the line under it. */
function countOf(shown: readonly Shown[]): string {
  let count = 0;
  for (const { words } of shown)
    for (const [card, keys] of words) count += card === 'stages' ? 1 : keys.length;
  if (count === 0) return 'Nothing matches. Try fewer letters, or empty the box to see everything.';
  return `${String(count)} ${count === 1 ? 'box matches' : 'boxes match'}.`;
}

/** A box for every key, empty where the funder uses the shipped word. */
function boxesFor(saved: Saved): Words {
  const own = new Map(saved.words.map(({ key, text }) => [key, text]));
  return Object.fromEntries(wordingKeys.map((key) => [key, own.get(key) ?? ''])) as Words;
}

const stagesText = (saved: Saved) => saved.defaultStages.join('\n');

/** The lines of the stages box that say something, trimmed. */
const stageLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

/**
 * Where the server's problem belongs on this page: a word's box by its key,
 * or the stages box. The body's lists are sent in the order of `sent`.
 */
function fieldFor(sent: readonly WordingKey[]) {
  return (field: string): string => {
    const word = /^body\.words\.(\d+)/.exec(field);
    const key = word ? sent[Number(word[1])] : undefined;
    return key ? boxOf(key) : 'defaultStages';
  };
}

function WordingForm({ initial }: { initial: Saved }) {
  const { refresh } = useSession();
  const [saved, setSaved] = useState(initial);
  const [words, setWords] = useState(() => boxesFor(initial));
  const [stages, setStages] = useState(() => stagesText(initial));
  const [done, setDone] = useState(false);
  const [filter, setFilter] = useState('');

  const savedWords = boxesFor(saved);
  const dirty =
    wordingKeys.some((key) => words[key].trim() !== savedWords[key]) ||
    stageLines(stages).join('\n') !== stagesText(saved);
  useLeaveGuard(dirty);

  const form = useSubmit(FIELDS, async () => {
    const sent = wordingKeys.filter((key) => words[key].trim() !== '');
    let result: Saved;
    try {
      result = await saveWording(saved, {
        words: sent.map((key) => ({ key, text: words[key].trim() })),
        defaultStages: stageLines(stages),
      });
    } catch (error) {
      // The box with the problem may be one the filter hides.
      setFilter('');
      throw remap(error, fieldFor(sent));
    }
    setSaved(result);
    setWords(boxesFor(result));
    setStages(stagesText(result));
    setDone(true);
    // Every page reads the words from the session; if it cannot be read now, the next load shows them.
    await refresh().catch(() => undefined);
  });

  // The words as saved, so a box does not go as you type a new word in it.
  const shown = shownFor(filter, savedWords);

  return (
    <div className="flex flex-col gap-stack">
      <p className="text-body text-muted">
        Fairfold ships with everyday words. Change any of them to the ones your organisation uses.
        Leave a box empty to keep the word shown in it.
      </p>
      <div role="search" aria-label="Words" className="flex flex-col gap-2">
        <FormField
          id="filter"
          label="Find a word"
          hint="Type a word, or the name of a tool or a group."
          className="max-w-md"
        >
          <Input
            type="search"
            value={filter}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setFilter(event.target.value);
            }}
          />
        </FormField>
        <p role="status" className="text-body text-muted">
          {filter.trim() !== '' && countOf(shown)}
        </p>
      </div>
      {shown.length > 0 && <JumpLinks shown={shown} />}
      <form
        noValidate
        aria-label="Wording"
        onSubmit={form.onSubmit}
        className="flex flex-col gap-stack"
      >
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {shown.map((tool) => (
          <section
            key={tool.id}
            aria-labelledby={`words-in-${tool.id}`}
            className="flex flex-col gap-4"
          >
            <h2
              id={`words-in-${tool.id}`}
              className="text-xl font-semibold tracking-tight text-ink"
            >
              {tool.title}
            </h2>
            {tool.cards.map((card) => (
              <SettingsCard key={card} level="h3" id={cardId(card)} title={titleOf(card)}>
                {card === 'stages' ? (
                  <FormField
                    id="defaultStages"
                    label="Stages every new round starts with"
                    hint={`One stage on each line, in order, up to ${String(MAX_DEFAULT_STAGES)}. You can still change the stages of any round. Rounds you have already made keep theirs.`}
                    error={form.errorFor('defaultStages')}
                  >
                    <Textarea
                      name="defaultStages"
                      rows={5}
                      value={stages}
                      placeholder={SHIPPED_STAGES}
                      onChange={(event) => {
                        setDone(false);
                        setStages(event.target.value);
                      }}
                    />
                  </FormField>
                ) : (
                  <>
                    <p className="text-body text-muted">{wordingGroups[card].hint}</p>
                    <div className="grid items-end gap-x-6 gap-y-4 sm:grid-cols-2">
                      {(tool.words.get(card) ?? []).map((key) => (
                        <FormField
                          key={key}
                          id={boxOf(key)}
                          label={wordingCatalogue[key].default}
                          hint={wordingLabel(key)}
                          error={form.errorFor(boxOf(key))}
                        >
                          <Input
                            name={boxOf(key)}
                            value={words[key]}
                            maxLength={MAX_WORD_LENGTH}
                            placeholder={wordingCatalogue[key].default}
                            autoComplete="off"
                            onChange={(event) => {
                              setDone(false);
                              setWords((current) => ({ ...current, [key]: event.target.value }));
                            }}
                          />
                        </FormField>
                      ))}
                    </div>
                  </>
                )}
              </SettingsCard>
            ))}
          </section>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Save wording
          </Button>
          <p role="status" className="text-body font-medium text-success">
            {done && 'Wording saved.'}
          </p>
        </div>
      </form>
    </div>
  );
}

/** The cards on the page under their tools, each a link that moves focus to its heading. */
function JumpLinks({ shown }: { shown: readonly Shown[] }) {
  return (
    <nav aria-label="Groups of words" className="rounded-lg border border-divider p-gutter sm:p-6">
      <ul role="list" className="-mb-4 gap-x-6 sm:columns-[12rem]">
        {shown.map((tool) => (
          <li key={tool.id} className="break-inside-avoid pb-4">
            <p className="text-body font-semibold text-ink">{tool.title}</p>
            <ul role="list">
              {tool.cards.map((card) => (
                <li key={card}>
                  <a
                    href={`#${cardId(card)}`}
                    className="inline-flex min-h-target items-center text-body"
                    onClick={(event) => {
                      const heading = document.getElementById(cardId(card));
                      if (heading === null) return;
                      event.preventDefault();
                      focusElement(heading, { preventScroll: true });
                      heading.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
                    }}
                  >
                    {titleOf(card)}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The API's problem with each field renamed by `rename`; anything else as it came. */
function remap(error: unknown, rename: (field: string) => string): unknown {
  const problem = asProblem(error);
  if (problem === null) return error;
  return {
    ...problem,
    errors: problem.errors.map(({ field, message }) => ({ field: rename(field), message })),
  };
}

function Wording() {
  const { state, retry } = useLoad(loadWording);
  return (
    <WhenLoaded state={state} label="Loading wording" retry={retry}>
      {(wording) => <WordingForm initial={wording} />}
    </WhenLoaded>
  );
}

/** The words the funder uses in place of the shipped ones, and its default stages. */
export default function WordingPage() {
  return (
    <SettingsFrame title="Wording">
      <Wording />
    </SettingsFrame>
  );
}
