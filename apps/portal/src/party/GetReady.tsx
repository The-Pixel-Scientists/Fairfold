// SPDX-License-Identifier: AGPL-3.0-or-later

import { getPreferences, getProfile, listMyOrganisations } from '@pixel-scientists/party/contracts';
import { PREFERENCES_PATH } from '@pixel-scientists/party/portal';
import { Link, LoadingState, TaskList, useWording } from '@pixel-scientists/ui';
import type { TaskItem } from '@pixel-scientists/ui';
import { useId } from 'react';

import { callApi } from '../api.ts';
import { standaloneLink } from '../links.ts';
import { ORGANISATIONS_PATH, PROFILE_PATH } from '../paths.ts';
import { choseEveryPurpose, futureFundingChoice } from './consent.ts';
import { useRead } from './useRead.ts';

const tasks = [
  { label: 'Your details', to: PROFILE_PATH, hint: 'Your name and phone number.' },
  {
    label: 'Your organisations',
    to: ORGANISATIONS_PATH,
    hint: null,
  },
  {
    label: 'How we contact you',
    to: PREFERENCES_PATH,
    hint: 'Optional. Choose what we can email you about, such as new grants.',
  },
] as const;

/**
 * The profile and organisations, and the person's choice for each purpose
 * the funder offers. Without those choices the step counts as done once
 * there is a choice about future funding, as it did before it listed every
 * purpose (#326).
 */
const readProgress = () =>
  Promise.all([
    callApi(getProfile, {}),
    callApi(listMyOrganisations, {}),
    callApi(getPreferences, {}).catch(() => null),
  ]);

/** What an applicant can do before a grant opens, and how far they have got. */
export function GetReady() {
  const { read } = useRead(readProgress);
  const titleId = useId();
  const word = useWording();

  let list;
  if (read.status === 'ready') {
    const [profile, { organisations }, preferences] = read.data;
    const done = [
      profile.givenName !== null && profile.familyName !== null,
      organisations.length > 0,
      preferences === null
        ? futureFundingChoice(profile) !== undefined
        : choseEveryPurpose(preferences),
    ];
    const items: TaskItem[] = tasks.map((task, index) => ({
      ...task,
      // The funder's own word for who applies, such as "charity or group".
      hint: task.hint ?? `The ${word('applicant.organisation')} you apply for.`,
      status: done[index] === true ? 'completed' : 'not-started',
    }));
    list = <TaskList label="Get ready to apply" items={items} />;
  } else if (read.status === 'loading') {
    list = <LoadingState label="Loading your progress" />;
  } else {
    list = (
      <>
        <p className="text-body text-ink">We could not check how far you have got.</p>
        <ul role="list" className="flex flex-col">
          {tasks.map(({ label, to }) => (
            <li key={to}>
              <Link to={to} className={standaloneLink}>
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-xl font-semibold tracking-tight text-ink">
        Get ready to apply
      </h2>
      <p className="max-w-prose text-body text-ink">
        Add these before a grant opens. Each one takes a few minutes.
      </p>
      {list}
    </section>
  );
}
