// SPDX-License-Identifier: AGPL-3.0-or-later

import { Disclosure, FormField, Textarea } from '@pixel-scientists/ui';

import { MAX_SCORE_WORDS } from '../../contracts/index.ts';
import { boxId, describedIn, scoresOf } from './rubricDraft.ts';
import type { Item } from './rubricDraft.ts';

export interface ScoreWordsProps {
  item: Item;
  index: number;
  /** What the criterion is called, for the names of the boxes. */
  name: string;
  /** Whether reviews are in, so the descriptions can be read and not changed. */
  locked: boolean;
  error: string | undefined;
  onChange: (words: Item['words']) => void;
}

/** How long a description is, once it nears the most a box takes. */
const lengthWords = (words: string): string | undefined =>
  words.length < MAX_SCORE_WORDS * 0.8
    ? undefined
    : words.length < MAX_SCORE_WORDS
      ? `${String(words.length)} of ${String(MAX_SCORE_WORDS)} characters`
      : `${String(MAX_SCORE_WORDS)} characters, the most this takes`;

/** What each score on a criterion's scale means, one box for each, closed until somebody wants it. */
export function ScoreWords({ item, index, name, locked, error, onChange }: ScoreWordsProps) {
  const scores = scoresOf(item);
  const described = describedIn(item);
  if (scores.length === 0) {
    return (
      <p className="text-sm text-muted">
        Enter a lowest and a highest score to say what each score means.
      </p>
    );
  }
  if (locked && described === 0) return null;
  return (
    <Disclosure
      label={
        <span>
          What each score means<span className="sr-only"> for {name}</span>{' '}
          <span className="font-normal text-muted">
            {described === 0
              ? '(none described yet)'
              : `(${String(described)} of ${String(scores.length)} described)`}
          </span>
        </span>
      }
    >
      <div className="flex flex-col gap-3 pt-2 pb-1">
        {locked ? (
          <dl className="grid max-w-prose grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body">
            {scores.map((score) => (
              <div key={score} className="contents">
                <dt className="text-end font-semibold text-ink tabular-nums">{score}</dt>
                <dd className="text-ink">{item.words[score] || 'No description'}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <>
            <p className="max-w-prose text-sm text-muted">
              Reviewers see these beside the scores as they choose. Say what they would see in an
              application that earns each one, so that a 3 means the same to everybody. Up to{' '}
              {MAX_SCORE_WORDS} characters each.
            </p>
            {error !== undefined && <p className="text-sm font-medium text-danger">{error}</p>}
            <div className="grid gap-3 lg:grid-cols-2">
              {scores.map((score, place) => (
                <FormField
                  key={score}
                  id={
                    place === 0
                      ? boxId(index, 'scoreWords')
                      : `${boxId(index, 'words')}-${String(score)}`
                  }
                  label={
                    <>
                      {score}
                      {place === 0
                        ? ', the lowest'
                        : place === scores.length - 1
                          ? ', the highest'
                          : ''}
                      <span className="sr-only"> for {name}</span>
                    </>
                  }
                  hint={lengthWords(item.words[score] ?? '')}
                >
                  <Textarea
                    rows={2}
                    className="resize-y"
                    maxLength={MAX_SCORE_WORDS}
                    value={item.words[score] ?? ''}
                    onChange={(event) => {
                      onChange({ ...item.words, [score]: event.currentTarget.value });
                    }}
                  />
                </FormField>
              ))}
            </div>
          </>
        )}
      </div>
    </Disclosure>
  );
}
