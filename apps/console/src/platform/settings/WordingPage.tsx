// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own words: what it calls each role, outcome and status, how
// it speaks of the organisations that apply, and the stages its new rounds
// start with. Every box shows the shipped word as its placeholder; an empty
// box uses it. The page sends everything whole, so emptying a box puts that
// word back to its default.

import {
  MAX_DEFAULT_STAGES,
  MAX_WORD_LENGTH,
  wordingCatalogue,
  wordOffered,
  wordingGroups,
  wordingKeys,
  wordingLabel,
  type WordingGroup,
  type WordingKey,
} from '@pixel-scientists/domain/platform';
import { getWording, updateWording } from '@pixel-scientists/domain/platform/settings';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Textarea,
  asProblem,
  useLeaveGuard,
  useSession,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsCard, SettingsFrame, WhenLoaded } from './SettingsFrame.tsx';
import { useLoad } from './useLoad.ts';

type Words = Readonly<Record<WordingKey, string>>;

interface Saved {
  readonly words: readonly { readonly key: WordingKey; readonly text: string }[];
  readonly defaultStages: readonly string[];
}

/** The shipped stages, shown as the placeholder; the server holds the list a new round really gets. */
const SHIPPED_STAGES = 'Intake\nReview\nDecision';

/** A key's box: its id and name, with no dot, so a link or a selector can name it. */
const boxOf = (key: WordingKey): string => key.replaceAll('.', '-');

const FIELDS = [...wordingKeys.map(boxOf), 'defaultStages'] as const;

const groups = Object.keys(wordingGroups) as WordingGroup[];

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

  const savedWords = boxesFor(saved);
  const dirty =
    wordingKeys.some((key) => words[key].trim() !== savedWords[key]) ||
    stageLines(stages).join('\n') !== stagesText(saved);
  useLeaveGuard(dirty);

  const form = useSubmit(FIELDS, async () => {
    const sent = wordingKeys.filter((key) => words[key].trim() !== '');
    let result: Saved;
    try {
      result = await callApi(updateWording, {
        body: {
          words: sent.map((key) => ({ key, text: words[key].trim() })),
          defaultStages: stageLines(stages),
        },
      });
    } catch (error) {
      throw remap(error, fieldFor(sent));
    }
    setSaved(result);
    setWords(boxesFor(result));
    setStages(stagesText(result));
    setDone(true);
    // Every page reads the words from the session; if it cannot be read now, the next load shows them.
    await refresh().catch(() => undefined);
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p className="text-body text-muted">
        Fairfold ships with everyday words. Change any of them to the ones your organisation uses.
        Leave a box empty to keep the word shown in it.
      </p>
      {groups.map((group) => (
        <SettingsCard key={group} title={wordingGroups[group].title}>
          <p className="text-body text-muted">{wordingGroups[group].hint}</p>
          {wordingKeys
            .filter((key) => wordingCatalogue[key].group === group && wordOffered(key))
            .map((key) => (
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
        </SettingsCard>
      ))}
      <SettingsCard title="Stages for new rounds">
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
      </SettingsCard>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save wording
        </Button>
        <p role="status" className="text-body font-medium text-success">
          {done && 'Wording saved.'}
        </p>
      </div>
    </form>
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

const loadWording = () => callApi(getWording, {});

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
