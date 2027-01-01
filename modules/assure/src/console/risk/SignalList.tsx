// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Risk signals in words (issue 203): each says whether it is raised, why,
// and what the funder's own rules ask for next. A signal asks a member to
// look; it never decides anything.

import { PermittedLink, Tag } from '@pixel-scientists/ui';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type { Signal } from '../../contracts/index.ts';
import { formatDay, incomeSourceWords, money, signalTitles } from '../words.ts';

const regions = new Intl.DisplayNames(LANGUAGE, { type: 'region' });

export const countryName = (code: string): string => regions.of(code) ?? code;

function Detail({ signal }: { signal: Signal }) {
  switch (signal.kind) {
    case 'screening':
      return (
        <p>
          {signal.confirmed === 1
            ? 'A colleague confirmed 1 match with the sanctions list.'
            : `Colleagues confirmed ${String(signal.confirmed)} matches with the sanctions list.`}{' '}
          Take advice before you fund or pay them.
        </p>
      );
    case 'country': {
      if (signal.countries.length === 0) {
        return <p className="text-muted">No countries of delivery recorded yet.</p>;
      }
      return (
        <p>
          {signal.countries
            .map(({ countryCode, score }) =>
              score === null
                ? `${countryName(countryCode)} (not scored)`
                : `${countryName(countryCode)} (${String(score)})`,
            )
            .join(', ')}
          . Flagged at a score of {String(signal.threshold)} or more.
        </p>
      );
    }
    case 'size': {
      if (signal.asked === null) {
        return <p className="text-muted">No budget or award to compare yet.</p>;
      }
      if (signal.income === null) {
        return (
          <p className="text-muted">
            Asks for {money(signal.asked.minor, signal.asked.currency)}. No income on record: enter
            one from the organisation&apos;s accounts.
          </p>
        );
      }
      const income = `${money(signal.income.incomeMinor, signal.income.currency)} for the year to ${formatDay(signal.income.yearEnd)} (${incomeSourceWords[signal.income.source].toLowerCase()})`;
      return (
        <p>
          Asks for {money(signal.asked.minor, signal.asked.currency)} against an income of {income}
          {signal.percent === null
            ? signal.asked.currency === signal.income.currency
              ? '.'
              : '. The two are in different currencies, so they are not compared.'
            : `: ${String(signal.percent)}% of income. Flagged over ${String(signal.threshold)}%.`}
        </p>
      );
    }
    case 'reports':
      return signal.overdue.length === 0 ? (
        <p className="text-muted">No earlier reports overdue.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {signal.overdue.map((report) => (
            <li key={`${report.applicationId}-${report.dueOn}-${report.title}`}>
              <PermittedLink
                permission="grants.applications.read"
                to={`/submissions/${report.applicationId}`}
              >
                {report.title}
              </PermittedLink>
              , due {formatDay(report.dueOn)}
            </li>
          ))}
        </ul>
      );
  }
}

/** Each signal with its finding, raised ones first. */
export function SignalList({ signals }: { signals: readonly Signal[] }) {
  const ordered = [...signals].sort((a, b) => Number(b.raised) - Number(a.raised));
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {ordered.map((signal) => (
        <li key={signal.kind} className="flex flex-col gap-2 py-3 first:pt-0">
          <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
            {signalTitles[signal.kind]}
            <Tag tone={signal.raised ? 'danger' : 'success'}>
              {signal.raised ? 'Flagged' : 'Clear'}
            </Tag>
          </p>
          <div className="text-body text-ink">
            <Detail signal={signal} />
          </div>
          {'action' in signal && signal.raised && signal.action !== '' && (
            <p className="text-body text-ink">
              <span className="font-medium">Next: </span>
              {signal.action}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
