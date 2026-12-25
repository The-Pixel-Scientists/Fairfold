// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the pages about someone's own data say (#398, ADR 0070): each right in
// plain English, and what the clock means for the person waiting. The dates
// come from the server; nothing here works one out.

import type { PortalRequest } from '@pixel-scientists/privacy/contracts';
import type { TagTone } from '@pixel-scientists/ui';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import { ukTimeOf } from '../apply/format.ts';

export { ukTimeOf };

interface Right {
  /** What the person wants, as a choice they make. */
  readonly choice: string;
  readonly hint: string;
  /** The same as a title, for the list and the request's own page. */
  readonly title: string;
}

export const rights: Readonly<Record<PortalRequest['kind'], Right>> = {
  access: {
    choice: 'Send me a copy of my data',
    hint: 'Everything the funder holds about you, and what it is used for.',
    title: 'A copy of your data',
  },
  rectification: {
    choice: 'Correct something about me',
    hint: 'When something held about you is wrong or incomplete. You can change your name and contact details yourself, under Your details.',
    title: 'A correction to your data',
  },
  erasure: {
    choice: 'Delete my data',
    hint: 'Some records have to stay for a time, such as payments made to you. You will be told which.',
    title: 'Your data deleted',
  },
  restriction: {
    choice: 'Stop using my data for now, but keep it',
    hint: 'For example while you ask for a correction, or because you need the data for a legal claim.',
    title: 'A pause on using your data',
  },
  portability: {
    choice: 'Give me my data to take somewhere else',
    hint: 'What you gave the funder, in a file another organisation can read.',
    title: 'Your data to take elsewhere',
  },
  objection: {
    choice: 'Stop using my data for something I object to',
    hint: 'Say what you want stopped, and why.',
    title: 'An objection to how your data is used',
  },
  automated_decision: {
    choice: 'Have a person look at a decision made by a computer',
    hint: 'When a decision about you was made with nobody involved.',
    title: 'A person to look at an automatic decision',
  },
  complaint: {
    choice: 'Complain about how my data was handled',
    hint: 'The funder must look into it and tell you what it found.',
    title: 'A complaint about your data',
  },
};

const dates = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2027-01-12` as "12 January 2027". */
export const dayOf = (date: string): string => dates.format(new Date(`${date}T00:00:00Z`));

type Clock = PortalRequest['clock'];

export const statusWords: Readonly<Record<Clock['state'], { words: string; tone: TagTone }>> = {
  running: { words: 'Being looked at', tone: 'info' },
  extended: { words: 'Taking longer', tone: 'info' },
  paused: { words: 'Waiting for you', tone: 'warning' },
  overdue: { words: 'Late', tone: 'danger' },
  closed: { words: 'Finished', tone: 'neutral' },
};

/** One line for the list: when to expect an answer, or that there is nothing more to come. */
export function whenAnswered({ state, dueOn }: Clock): string {
  if (state === 'closed') return 'Finished';
  if (state === 'paused' || dueOn === null) return 'Waiting to hear from you';
  return state === 'overdue'
    ? `An answer was due by ${dayOf(dueOn)}`
    : `Expect an answer by ${dayOf(dueOn)}`;
}

const closed: Readonly<Record<string, string>> = {
  completed: 'has dealt with your request.',
  refused:
    'has decided not to do what you asked. It must tell you why. You can complain if you disagree.',
  withdrawn: 'has stopped work on it, because you withdrew it.',
  identity_not_confirmed: 'closed your request, because it could not be sure who sent it.',
};

const paused: Readonly<Record<string, string>> = {
  identity_proof: 'needs to be sure who you are before it can go on.',
  clarification: 'needs to know more about what you are asking for.',
};

/** What is happening with a request, in a sentence or two, for its own page. */
export function whatHappens(request: PortalRequest, funder: string, regulator: string): string {
  const { clock, clockEvents } = request;
  const last = (kind: 'closed' | 'paused') =>
    clockEvents.findLast((event) => event.kind === kind)?.reason ?? '';
  switch (clock.state) {
    case 'closed':
      return `${funder} ${closed[last('closed')] ?? 'has closed your request.'}`;
    case 'paused':
      return `${funder} ${paused[last('paused')] ?? 'needs something from you.'} Read the messages below and reply there. The time it has to answer is on hold until you do.`;
    case 'overdue':
      return clock.dueOn === null
        ? `${funder} should have answered by now.`
        : `${funder} should have answered by ${dayOf(clock.dueOn)}. Write to them below. If that does not help, you can complain to the ${regulator}.`;
    case 'extended':
      return clock.dueOn === null
        ? `${funder} needs longer to answer.`
        : `${funder} needs longer, and now has until ${dayOf(clock.dueOn)} to answer.`;
    case 'running':
      return clock.dueOn === null
        ? `${funder} is looking at your request.`
        : `${funder} has until ${dayOf(clock.dueOn)} to answer.`;
  }
}
