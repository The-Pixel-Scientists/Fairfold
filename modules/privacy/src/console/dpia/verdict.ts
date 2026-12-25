// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a DPIA says so far, worked out from the draft as it is edited (#308):
// how the screening answers fall, how high each risk is, and what is still
// missing before sign-off. Nothing here is stored; the page shows it beside
// the form so the person filling it in sees what their answers mean.

import { formatNumber } from '@pixel-scientists/domain/platform';

/** A risk's level from how likely and how severe it is, as the ICO's sample DPIA scores it. */
export type RiskLevel = 'low' | 'medium' | 'high';

const LIKELIHOOD: Readonly<Record<string, number>> = { remote: 1, possible: 2, probable: 3 };
const SEVERITY: Readonly<Record<string, number>> = { minimal: 1, significant: 2, severe: 3 };

export function riskLevel(likelihood: string, severity: string): RiskLevel {
  const score = (LIKELIHOOD[likelihood] ?? 1) * (SEVERITY[severity] ?? 1);
  return score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
}

export const riskLevelWords: Readonly<Record<RiskLevel, string>> = {
  low: 'Low risk',
  medium: 'Medium risk',
  high: 'High risk',
};

interface Drafted {
  screening: Readonly<Record<string, string>>;
  risks: readonly { likelihood: string; severity: string; mitigation: string }[];
  dpoAdvice: string;
}

export interface Verdict {
  screening: { yes: number; unsure: number; unanswered: number };
  levels: Readonly<Record<RiskLevel, number>>;
  /** High risks with nothing said about how they will be reduced. */
  highUnreduced: number;
  /** Sentences, most pressing first. */
  says: string[];
}

const count = (n: number, one: string, other = `${one}s`) =>
  `${formatNumber(n)} ${n === 1 ? one : other}`;

/** What the draft says, against the screening questions asked. */
export function verdictOf(
  draft: Drafted,
  questionIds: readonly string[],
  /** What the organisation calls its data protection regulator. */
  regulator: string,
): Verdict {
  const answers = questionIds.map((id) => draft.screening[id]);
  const yes = answers.filter((answer) => answer === 'yes').length;
  const unsure = answers.filter((answer) => answer === 'unsure').length;
  const unanswered = answers.filter((answer) => answer === undefined || answer === '').length;
  const levels = { low: 0, medium: 0, high: 0 };
  let highUnreduced = 0;
  for (const risk of draft.risks) {
    const level = riskLevel(risk.likelihood, risk.severity);
    levels[level] += 1;
    if (level === 'high' && risk.mitigation.trim() === '') highUnreduced += 1;
  }

  const says: string[] = [];
  if (unanswered > 0) {
    says.push(
      `${count(unanswered, 'screening question')} ${unanswered === 1 ? 'has' : 'have'} no answer yet.`,
    );
  }
  if (unsure > 0) {
    says.push(
      `${count(unsure, 'screening answer')} ${unsure === 1 ? 'is' : 'are'} Not sure. Settle ${unsure === 1 ? 'it' : 'them'} with your data protection officer.`,
    );
  }
  if (yes > 0) {
    says.push(
      `The processing is likely to be high risk to people (${count(yes, 'screening answer')} Yes), so a DPIA is required before it starts.`,
    );
  } else if (unanswered === 0 && unsure === 0) {
    says.push('No screening answer points to high risk. Keeping this DPIA is still good practice.');
  }
  if (draft.risks.length === 0) {
    says.push('No risks are recorded yet.');
  }
  if (highUnreduced > 0) {
    says.push(
      `${count(highUnreduced, 'high risk')} ${highUnreduced === 1 ? 'says' : 'say'} nothing about how ${highUnreduced === 1 ? 'it' : 'they'} will be reduced.`,
    );
  }
  if (levels.high > 0) {
    says.push(
      `If a risk stays high after the steps you take, you must consult the ${regulator} before the processing starts (GDPR, Article 36).`,
    );
  }
  if (draft.dpoAdvice.trim() === '') {
    says.push('Your data protection officer’s advice is not recorded yet.');
  }
  return { screening: { yes, unsure, unanswered }, levels, highUnreduced, says };
}
