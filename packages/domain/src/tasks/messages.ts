// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the platform says about a task or a task template (issue 179), in the
// words of docs/CONTENT-STYLE.md: what is wrong and how to fix it. No
// message repeats a title or a name.

import { catalogueParams } from '../platform/messages.ts';

export const tasksMessages = {
  title: 'Say what needs doing, such as "Chase the signed agreement".',
  titleTooLong: 'Keep the task to 200 characters or fewer.',
  lineBreaks: 'Remove line breaks and hidden characters.',
  detailTooLong: 'Keep the detail to 2,000 characters or fewer.',
  hiddenCharacters: 'Remove hidden characters.',
  dueOn: 'Enter the date it is due, such as 31 3 2027, or leave it empty.',
  assignee: 'Choose someone on your team who can see this record, or nobody yet.',
  nothingChanged: 'Change something about the task first.',
  notYours:
    'You can change a task you made, one given to you, or one on a record you can see. This one is none of those.',
  dueDays: 'Enter how many days after it is due, from 0 to 365.',
  stage: 'Choose a stage of this round.',
  tooManyTemplates: 'A round can make up to 40 tasks. Remove one first.',
  templateGone: 'One of these tasks is no longer on the round. Reload the page and try again.',
} as const;

export type TasksMessage = (typeof tasksMessages)[keyof typeof tasksMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: TasksMessage) {
  return { error: message, params: catalogueParams };
}
