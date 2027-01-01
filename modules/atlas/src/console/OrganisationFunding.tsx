// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parts of "who else funds them" that an organisation's page in CRM, an
// application's page and the page of its own all share: what is said about
// the figures, and the recipients of the same name for a colleague to settle.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  cx,
  HorizontalBars,
  Link,
  Notice,
  useCan,
  useLoad,
} from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { answerRecipient, regionName, removeRecipientAnswer } from '../contracts/index.ts';
import type { OrganisationFunding, RecipientSuggestion } from '../contracts/index.ts';
import { loadOrganisationFunding } from './loaders.ts';
import { RowButton, Said } from './Page.tsx';
import { funderPath, organisationPath, SETTINGS_PATH } from './paths.ts';
import { count, formatDay, money, number, shortMoney } from './words.ts';

const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

const yearOf = (day: string) => day.slice(0, 4);
const years = (first: string, last: string) =>
  yearOf(first) === yearOf(last) ? yearOf(last) : `${yearOf(first)} to ${yearOf(last)}`;

/** "£11,000 in 4 grants from 2 other funders, 2023 to 2026." */
export function sumUp(funding: OrganisationFunding): string {
  const { grants, amountMinor, otherCurrency, currency, funderCount } = funding;
  const { firstAwardedOn: first, lastAwardedOn: last } = funding;
  if (first === null || last === null) {
    return `No other funder has published a grant to ${funding.name} that we can match. They may still have some, as not every funder publishes.`;
  }
  const given = `${count(grants, 'grant')} from ${count(funderCount, 'other funder')}`;
  return `${grants === otherCurrency ? given : `${money(amountMinor, currency)} in ${given}`}, ${years(first, last)}.`;
}

/** Who has given the most, and how much of the money rests on them. */
export function mostFrom({ funders, funderCount, amountMinor, currency }: OrganisationFunding) {
  const [largest] = funders;
  if (largest === undefined || largest.amountMinor === 0) return null;
  if (funderCount === 1) return `${largest.name} is the one other funder on record.`;
  const share = Math.round((largest.amountMinor / amountMinor) * 100);
  return `${largest.name} has given most: ${money(largest.amountMinor, currency)}, ${number(share)}% of the money.`;
}

/** What the figures leave out, and what would make them better. */
export function AboutFigures({
  funding,
  onRecord = false,
}: {
  funding: OrganisationFunding;
  /** Whether this is already the organisation's own record, where a number is added. */
  onRecord?: boolean;
}) {
  const setsUp = useCan('atlas.settings.manage');
  const { own, currency, perhapsUs, otherCurrency, alsoKnownAs, numbers, grants } = funding;
  const lines: { key: string; words: ReactNode }[] = [
    ...(grants === 0
      ? []
      : [
          {
            key: 'publish',
            words:
              'Only funders who publish their grants are here, so they may have had others too.',
          },
        ]),
    ...(otherCurrency === 0
      ? []
      : [
          {
            key: 'currency',
            words: `${count(otherCurrency, 'grant')} in another currency ${otherCurrency === 1 ? 'is' : 'are'} counted, but not in the money.`,
          },
        ]),
    ...(own.grants === 0
      ? []
      : [
          {
            key: 'own',
            words: `Your own ${count(own.grants, 'published grant')} to them, worth ${money(own.amountMinor, currency)}, ${own.grants === 1 ? 'is' : 'are'} left out.`,
          },
        ]),
    ...(alsoKnownAs.length === 0
      ? []
      : [
          {
            key: 'names',
            words: `Also published as ${listed(alsoKnownAs.map(({ name }) => name))}.`,
          },
        ]),
  ];
  return (
    <>
      {numbers.length === 0 && (
        <Notice title="Their record has no charity or company number">
          Published grants are matched by those numbers.{' '}
          {onRecord ? (
            'Add one to this record and theirs show here.'
          ) : (
            <>
              Add one to <Link to={organisationPath(funding.organisationId)}>their record</Link> and
              theirs show here.
            </>
          )}
        </Notice>
      )}
      {perhapsUs !== null && (
        <Notice title={`Is ${perhapsUs.name} your organisation?`}>
          A funder with your name is counted here.{' '}
          {setsUp ? (
            <>
              Say so in <Link to={SETTINGS_PATH}>Funding Map settings</Link> and its grants are left
              out.
            </>
          ) : (
            'An administrator can say so in Funding Map settings, and its grants are left out.'
          )}
        </Notice>
      )}
      {lines.length > 0 && (
        <ul role="list" className="flex max-w-prose flex-col gap-1 text-sm text-muted">
          {lines.map(({ key, words }) => (
            <li key={key}>{words}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The funders who have given the most, each with a bar and its figures in words. */
export function FunderBars({ funding, most }: { funding: OrganisationFunding; most: number }) {
  const { currency } = funding;
  const top = funding.funders.slice(0, most);
  const largest = Math.max(1, ...top.map(({ amountMinor }) => amountMinor));
  return (
    <HorizontalBars
      series={[{ name: 'Money', fill: 'fill-info' }]}
      max={largest}
      rows={top.map(({ id, name, grants, amountMinor, lastAwardedOn }) => ({
        key: id,
        label: (
          <>
            <Link to={funderPath(id)}>{name}</Link>
            <span className="block text-sm text-muted">
              <span className="sr-only">{money(amountMinor, currency)} in </span>
              {count(grants, 'grant')}, {grants > 1 && 'newest '}
              {formatDay(lastAwardedOn)}
            </span>
          </>
        ),
        values: [{ value: amountMinor, text: shortMoney(amountMinor, currency) }],
      }))}
    />
  );
}

function aboutSuggestion(row: RecipientSuggestion, currency: string): string {
  const { grants, otherCurrency, funders, funderCount, places } = row;
  const from =
    funderCount > funders.length
      ? `${funders.join(', ')} and ${number(funderCount - funders.length)} more`
      : listed(funders);
  const worth = otherCurrency === grants ? '' : ` worth ${money(row.amountMinor, currency)}`;
  const where = places.length === 0 ? '' : ` (${listed(places.slice(0, 3).map(regionName))})`;
  return `${count(grants, 'grant')}${worth} from ${from}, ${years(row.firstAwardedOn, row.lastAwardedOn)}${where}.`;
}

/** The digits of a charity or company number, or null for any other id. */
const registered = (id: string | null): string | null =>
  /^GB-(?:CHC|SC|NIC|COH)-(.+)$/.exec(id ?? '')?.[1] ?? null;

/** Which of several recipients of one name an answer was about. */
const publishedWith = (reference: string | null): string =>
  reference === null
    ? 'with no number'
    : registered(reference) === null
      ? `with the id ${reference}`
      : `with the number ${registered(reference) ?? ''}`;

function numberWords({ number: given, reference }: RecipientSuggestion): string {
  if (given !== null) {
    return `Published with another number, ${registered(given) ?? given}. Check it before you say yes.`;
  }
  return reference === null
    ? 'Published with no number.'
    : 'Published with an id that is not a charity or company number.';
}

/**
 * Recipients with the organisation's name whom no number settles, and what
 * colleagues have said about others. Each answer comes back with the figures.
 */
export function SameName({
  funding,
  onChange,
  headingLevel: Heading = 'h3',
}: {
  funding: OrganisationFunding;
  onChange: (funding: OrganisationFunding) => void;
  headingLevel?: 'h2' | 'h3';
}) {
  const may = useCan('atlas.matches.manage');
  const heading = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  const { organisationId, suggestions, moreSuggestions, answers, currency, name } = funding;
  if (suggestions.length === 0 && answers.length === 0 && notice === '') return null;

  async function change(work: () => Promise<OrganisationFunding>, words: string) {
    if (pending) return;
    setPending(true);
    setProblem('');
    setNotice('');
    try {
      onChange(await work());
      setNotice(words);
      // The row somebody pressed in has gone, and with it their place on the page.
      heading.current?.focus();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      // Somebody else has answered. What they said is in the list to read, and to take back.
      if (hasChanged(error)) await loadOrganisationFunding(organisationId).then(onChange, () => {});
    } finally {
      setPending(false);
    }
  }
  const answer = (row: RecipientSuggestion, same: boolean) =>
    change(
      () =>
        call(
          answerRecipient,
          { params: { organisationId }, body: { grantId: row.grantId, same } },
          { openedAt: row.updatedAt },
        ),
      same
        ? `Their ${count(row.grants, 'grant')} ${row.grants === 1 ? 'is' : 'are'} now counted.`
        : 'Kept apart. You will not be asked about them again.',
    );

  return (
    <div
      className={cx(
        'flex flex-col gap-3',
        Heading === 'h2'
          ? 'rounded-lg border border-divider bg-surface p-gutter'
          : 'border-t border-divider pt-4',
      )}
    >
      <Heading
        ref={heading}
        tabIndex={-1}
        className={cx(
          'font-semibold text-ink',
          Heading === 'h2' ? 'text-lg tracking-tight' : 'text-body',
        )}
      >
        Published under the same name
      </Heading>
      <Said notice={notice} problem={problem} />
      {suggestions.length > 0 && (
        <>
          <p className="max-w-prose text-body text-ink">
            These may be {name}, or somebody else. They are in no figure here until a colleague says
            they are the same.
          </p>
          <ul role="list" className="flex flex-col divide-y divide-divider">
            {suggestions.map((row) => (
              <li
                key={row.grantId}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-body font-medium break-words text-ink">{row.name}</p>
                  <p className="max-w-prose text-sm text-muted">
                    {aboutSuggestion(row, currency)} {numberWords(row)}
                  </p>
                </div>
                {may && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      aria-disabled={pending || undefined}
                      onClick={() => void answer(row, true)}
                    >
                      Yes, the same{' '}
                      <span className="sr-only">
                        as {row.name}, {row.number ?? row.reference ?? 'no number'}
                      </span>
                    </Button>
                    <Button
                      aria-disabled={pending || undefined}
                      onClick={() => void answer(row, false)}
                    >
                      No, somebody else{' '}
                      <span className="sr-only">
                        for {row.name}, {row.number ?? row.reference ?? 'no number'}
                      </span>
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {moreSuggestions > 0 && (
            <p className="text-sm text-muted">
              {count(moreSuggestions, 'more')} with this name will show as you answer these.
            </p>
          )}
        </>
      )}
      {answers.length > 0 && (
        <ul role="list" className="flex flex-col gap-2 text-sm text-muted">
          {answers.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
            >
              <span className="min-w-0 break-words">
                {row.name}, published {publishedWith(row.reference)}, is{' '}
                {row.same ? 'the same organisation' : 'somebody else'}. Said by{' '}
                {row.by ?? 'a colleague'} on {formatDay(row.at)}.
              </span>
              {may && (
                <RowButton
                  about={`the answer about ${row.name}, ${row.reference ?? 'no number'}`}
                  onClick={() =>
                    void change(async () => {
                      await call(removeRecipientAnswer, {
                        params: { organisationId, matchId: row.id },
                      });
                      return loadOrganisationFunding(organisationId);
                    }, 'Undone.')
                  }
                >
                  Undo
                </RowButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What the API gave, and then what each answer changed it to. */
export function useOrganisationFunding(organisationId: string) {
  const { state, retry } = useLoad(loadOrganisationFunding, organisationId);
  const [changed, setChanged] = useState<OrganisationFunding | null>(null);
  return {
    state:
      state.status === 'ready' && changed?.organisationId === organisationId
        ? { status: 'ready' as const, value: changed }
        : state,
    retry,
    change: setChanged,
  };
}
