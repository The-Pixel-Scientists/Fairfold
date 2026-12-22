// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The members who chose to be found, to search and read a page at a time.
// What is searched for may be a name, so it goes in the request's body and
// never in the page's address.

import { formatNumber } from '@pixel-scientists/domain/platform';
import type { DirectoryPage, DirectoryPerson } from '@pixel-scientists/membership/contracts';
import { Button, FormField, Input, LoadingState, Tag } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { Paragraphs } from '../apply/parts.tsx';
import { Card, reasonOf } from '../own/parts.tsx';
import { useRead } from '../party/useRead.ts';

/** Reads one page of members, for the words and from the cursor given. */
export type SearchDirectory = (
  query: Readonly<{ words?: string; cursor?: string }>,
) => Promise<DirectoryPage>;

function Person({ person }: { person: DirectoryPerson }) {
  // Many call the grade Organisation, and once is enough.
  const under = [person.organisation ? 'Organisation' : '', person.grade, person.place].filter(
    (text, at, all) => text !== '' && all.indexOf(text) === at,
  );
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {person.name}
          {person.postNominals !== '' && (
            <span className="font-normal text-muted">{` ${person.postNominals}`}</span>
          )}
        </h2>
        <p className="text-body text-muted [overflow-wrap:anywhere]">{under.join(', ')}</p>
      </div>
      {person.about !== '' && (
        <div className="flex flex-col gap-3">
          <Paragraphs text={person.about} />
        </div>
      )}
      {person.interests.length > 0 && (
        <ul role="list" aria-label="Interests" className="flex flex-wrap gap-2">
          {person.interests.map((name) => (
            <li key={name}>
              <Tag tone="neutral">{name}</Tag>
            </li>
          ))}
        </ul>
      )}
      {(person.link !== '' || person.email !== null) && (
        <div className="flex flex-col items-start gap-1 text-body">
          {person.link !== '' && (
            <a
              href={person.link}
              rel="nofollow noreferrer"
              className="inline-flex min-h-target items-center [overflow-wrap:anywhere]"
            >
              {person.link.replace(/^https:\/\//, '')}
            </a>
          )}
          {person.email !== null && (
            <a
              href={`mailto:${person.email}`}
              className="inline-flex min-h-target items-center [overflow-wrap:anywhere]"
            >
              {person.email}
            </a>
          )}
        </div>
      )}
    </Card>
  );
}

const found = (total: number, words: string): string => {
  const members = `${formatNumber(total)} ${total === 1 ? 'member' : 'members'}`;
  return words === '' ? members : `${members} found for “${words}”`;
};

/** One search's answer. A new search starts this afresh. */
function Results({ search, words }: { search: SearchDirectory; words: string }) {
  const readFirst = useCallback(() => search(words === '' ? {} : { words }), [search, words]);
  const { read, retry } = useRead(readFirst);
  const [more, setMore] = useState<readonly DirectoryPage[]>([]);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (read.status === 'loading') return <LoadingState label="Looking" />;
  if (read.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-4">
        <p role="alert" className="max-w-prose text-body text-ink">
          {read.limited ?? 'We could not look. Check that you are online, then try again.'}
        </p>
        <Button className="w-full sm:w-auto" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  }
  const pages = [read.data, ...more];
  const cursor = pages.at(-1)?.nextCursor ?? null;
  const people = pages.flatMap(({ items }) => items);
  return (
    <>
      <p role="status" className="text-body text-muted">
        {found(read.data.total, words)}
      </p>
      {people.length === 0 ? (
        <p className="max-w-prose text-body text-ink">
          {words === ''
            ? 'No members have chosen to be found yet.'
            : 'Try fewer words, or part of a name or place.'}
        </p>
      ) : (
        <ul role="list" className="flex flex-col gap-4">
          {people.map((person) => (
            <Person key={person.id} person={person} />
          ))}
        </ul>
      )}
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      {cursor !== null && (
        <div>
          <Button
            className="w-full sm:w-auto"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (pending) return;
              setPending(true);
              setProblem(null);
              search({ ...(words === '' ? {} : { words }), cursor }).then(
                (page) => {
                  setMore([...more, page]);
                  setPending(false);
                },
                (error: unknown) => {
                  setProblem(reasonOf(error));
                  setPending(false);
                },
              );
            }}
          >
            {pending ? 'Loading…' : 'Show more members'}
          </Button>
        </div>
      )}
    </>
  );
}

export function Directory({ search }: { search: SearchDirectory }) {
  const [typed, setTyped] = useState('');
  const [words, setWords] = useState('');
  return (
    <>
      <form
        role="search"
        noValidate
        className="flex max-w-prose flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          setWords(typed.trim());
        }}
      >
        <div className="min-w-0 grow">
          <FormField
            id="directory-search"
            label="Find a member"
            hint="Part of a name, a place, an interest or a kind of work."
          >
            <Input
              type="search"
              autoComplete="off"
              maxLength={100}
              value={typed}
              onChange={(event) => {
                setTyped(event.currentTarget.value);
              }}
            />
          </FormField>
        </div>
        <Button type="submit" variant="primary" className="w-full sm:w-auto">
          Search
        </Button>
      </form>
      <Results key={words} search={search} words={words} />
    </>
  );
}
