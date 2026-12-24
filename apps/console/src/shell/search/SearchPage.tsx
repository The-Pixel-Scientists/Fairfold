// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Everything a search found, by kind of record, with where each one stands.
// Someone arrives from the header's box with their term already searched, or
// types one here.

import { normaliseSearchTerm, SEARCH_LIST_LIMIT } from '@pixel-scientists/domain/platform/search';
import {
  Button,
  FormField,
  Input,
  Link,
  LoadingState,
  NotFoundPage,
  PageHeader,
  Tag,
  hasPermission,
  useSession,
} from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import { useId, useState } from 'react';

import { findable, findableWords } from './addresses.ts';
import { useSearchTerm } from './SearchTerm.tsx';
import { termProblem, useSearch } from './useSearch.ts';
import type { SearchOutcome } from './useSearch.ts';

export default function SearchPage() {
  const { state } = useSession();
  if (state.status !== 'ready') return null;
  if (findable(state.session).length === 0) return <NotFoundPage />;
  return <Search session={state.session} />;
}

function Search({ session }: { session: SessionData }) {
  const { term, hold } = useSearchTerm();
  const answer = useSearch(term, { session, limit: SEARCH_LIST_LIMIT, delay: 0 });
  return (
    <>
      <PageHeader
        title="Search"
        description={`${findableWords(session)}. Search by a name${hasPermission(session, 'party.records.read') ? ', an email address or a charity or company number' : ''}.`}
      />
      {/* A new form for each term, so one searched from the header shows here. */}
      <SearchForm key={term} term={term} onSearch={hold} />
      <p role="status" className="mt-6 text-body text-muted">
        {answer?.loading === false ? answer.status : ''}
      </p>
      {answer?.loading === true && <LoadingState label="Searching" />}
      {answer !== null && <Results answer={answer} />}
    </>
  );
}

function SearchForm({ term, onSearch }: { term: string; onSearch: (term: string) => void }) {
  const [value, setValue] = useState(term);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      role="search"
      aria-label="Everything"
      noValidate
      className="mt-6 flex max-w-xl flex-col gap-3 sm:flex-row sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        const next = normaliseSearchTerm(value);
        const wrong = next === '' ? 'Enter what you want to find' : termProblem(next);
        setProblem(wrong);
        if (wrong === null) onSearch(next);
      }}
    >
      <div className="min-w-0 flex-1">
        <FormField label="Search for" {...(problem === null ? {} : { error: problem })}>
          <Input
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
        </FormField>
      </div>
      <Button type="submit" variant="primary">
        Search
      </Button>
    </form>
  );
}

function Results({ answer: { groups, more } }: { answer: SearchOutcome }) {
  return (
    <div className="mt-6 flex flex-col gap-8">
      {groups.map((group) => (
        <Group key={group.id} group={group} />
      ))}
      {more && (
        <p className="text-body text-muted">
          Not everything that matched is shown. Type more of the name to narrow it down.
        </p>
      )}
    </div>
  );
}

function Group({ group: { label, options } }: { group: SearchOutcome['groups'][number] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold tracking-tight text-ink">
        {label}
      </h2>
      <ul
        role="list"
        className="divide-y divide-divider rounded-lg border border-divider bg-surface"
      >
        {options.map((option) => (
          <li
            key={option.id}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3"
          >
            <Link to={option.id} className="min-w-0 font-medium [overflow-wrap:anywhere]">
              {option.label}
            </Link>
            {option.secondary && <Tag tone="neutral">{option.secondary}</Tag>}
          </li>
        ))}
      </ul>
    </section>
  );
}
