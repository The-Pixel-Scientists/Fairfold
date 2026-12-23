// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form that takes no answer from this person now: it has closed, it has all
// the responses it can take, or it takes one from each person and has theirs.

import { buttonLook, Link, Notice, PageHeading } from '@pixel-scientists/ui';

import { responsePath } from './paths.ts';

export type OverState = 'closed' | 'full' | 'answered';

const WHY: Record<OverState, string> = {
  closed: 'This form has closed, so it no longer takes answers.',
  full: 'This form has all the responses it can take.',
  answered: 'You have already answered this form. It takes one response from each person.',
};

export interface FormOverProps {
  title: string;
  state: OverState;
  /** The funder's own words, or empty. */
  message: string;
  /** The person's one response, where they have given it. */
  responseId?: string | null;
  /** They were sending answers when they found out. */
  late?: boolean;
}

export function FormOver({
  title,
  state,
  message,
  responseId = null,
  late = false,
}: FormOverProps) {
  return (
    <div className="flex max-w-prose flex-col items-start gap-6">
      <PageHeading className="text-3xl sm:text-4xl">{title}</PageHeading>
      {late && state !== 'answered' && (
        <Notice tone="warning" title="Your answers were not sent">
          {state === 'closed'
            ? 'The form closed before they reached us.'
            : 'The last place went before they reached us.'}
        </Notice>
      )}
      <p className="text-lg text-ink">{WHY[state]}</p>
      {message !== '' && <p className="whitespace-pre-line text-body text-ink">{message}</p>}
      {responseId !== null && (
        <Link to={responsePath(responseId)} {...buttonLook('primary')}>
          Read your answers
        </Link>
      )}
    </div>
  );
}
