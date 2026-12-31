// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Working out the risk signals (issue 203) from the funder's rules and what
// grants and the registers say. Pure, so the rules are tested apart from the
// database. A signal whose rule is switched off is left out; one with nothing
// to look at yet shows, not raised, so a member sees the rule is on.

import { signalKinds } from '../../contracts/index.ts';
import type { Income, RiskSettings, Signal, SignalKind } from '../../contracts/index.ts';

export interface ApplicationFacts {
  readonly applicationId: string;
  /** Null for an individual's application (#209): there is no organisation to rate. */
  readonly organisationId: string | null;
  /** The round applied to, to name the application. */
  readonly roundName: string;
  readonly countries: readonly string[];
  readonly asked: { readonly minor: number; readonly currency: string } | null;
}

export interface Report {
  readonly applicationId: string;
  readonly title: string;
  readonly dueOn: string;
}

type Rules = Pick<
  RiskSettings,
  'countryFlagAt' | 'countryAction' | 'countries' | 'sizePercent' | 'sizeAction' | 'reportsShown'
>;

/** The country and size signals of one application. */
export function applicationSignals(
  rules: Rules,
  facts: ApplicationFacts,
  income: Income | null,
): Signal[] {
  const signals: Signal[] = [];
  if (rules.countryFlagAt !== null) {
    const threshold = rules.countryFlagAt;
    const scores = new Map(rules.countries.map(({ countryCode, score }) => [countryCode, score]));
    const countries = facts.countries
      .map((countryCode) => ({ countryCode, score: scores.get(countryCode) ?? null }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    signals.push({
      kind: 'country',
      raised: countries.some(({ score }) => score !== null && score >= threshold),
      threshold,
      action: rules.countryAction,
      countries,
    });
  }
  if (rules.sizePercent !== null) {
    const { asked } = facts;
    const comparable = asked !== null && income !== null && asked.currency === income.currency;
    const percent =
      comparable && income.incomeMinor > 0
        ? Math.round((asked.minor * 100) / income.incomeMinor)
        : null;
    signals.push({
      kind: 'size',
      raised:
        percent === null
          ? comparable && income.incomeMinor === 0 && asked.minor > 0
          : percent > rules.sizePercent,
      threshold: rules.sizePercent,
      action: rules.sizeAction,
      asked,
      income,
      percent,
    });
  }
  return signals;
}

/** The reports signal: earlier reports overdue, leaving out the application's own. */
export function reportsSignal(rules: Rules, overdue: readonly Report[], except?: string): Signal[] {
  if (!rules.reportsShown) return [];
  const earlier = overdue
    .filter(({ applicationId }) => applicationId !== except)
    .map(({ applicationId, title, dueOn }) => ({ applicationId, title, dueOn }));
  return [{ kind: 'reports', raised: earlier.length > 0, overdue: earlier }];
}

/** The screening signal: only once a member has confirmed a sanctions match. */
export const screeningSignal = (confirmed: number): Signal[] =>
  confirmed === 0 ? [] : [{ kind: 'screening', raised: true, confirmed }];

/** The kinds raised, each once, in a fixed order. */
export function raisedKinds(signals: readonly Signal[]): SignalKind[] {
  const raised = new Set(signals.filter(({ raised }) => raised).map(({ kind }) => kind));
  return signalKinds.filter((kind) => raised.has(kind));
}

/** The figure to compare with: the one with the latest year end, an entered one on a tie. */
export function latestIncome(incomes: readonly Income[]): Income | null {
  let best: Income | null = null;
  for (const income of incomes) {
    if (
      best === null ||
      income.yearEnd > best.yearEnd ||
      (income.yearEnd === best.yearEnd &&
        best.source === 'registry' &&
        income.source !== 'registry')
    ) {
      best = income;
    }
  }
  return best;
}

/** `completedAt` plus whole months, as a date, the day clamped to the month's last. */
export function addMonths(completedAt: string, months: number): string {
  const start = new Date(completedAt);
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + months;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(start.getUTCDate(), last);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

/** How far a saved check has got on `today`. */
export function checkStatus(
  completedAt: string | null,
  rules: { readonly checkValidMonths: number | null; readonly checkWarningDays: number },
  today: string,
): { status: 'in_progress' | 'complete' | 'expiring' | 'expired'; expiresOn: string | null } {
  if (completedAt === null) return { status: 'in_progress', expiresOn: null };
  if (rules.checkValidMonths === null) return { status: 'complete', expiresOn: null };
  const expiresOn = addMonths(completedAt, rules.checkValidMonths);
  if (expiresOn <= today) return { status: 'expired', expiresOn };
  const warn = new Date(`${today}T00:00:00Z`);
  warn.setUTCDate(warn.getUTCDate() + rules.checkWarningDays);
  return {
    status: expiresOn <= warn.toISOString().slice(0, 10) ? 'expiring' : 'complete',
    expiresOn,
  };
}
