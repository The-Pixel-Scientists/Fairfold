// SPDX-License-Identifier: AGPL-3.0-or-later
//
// insight's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value or names a table, cell
// or number. Validation messages are attached with says(), which marks them
// as written from a catalogue, so messageForIssue() shows them on both
// sides. Refusals are the detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const insightMessages = {
  reportName: 'Enter a name for the report.',
  dashboardName: 'Enter a name for the dashboard.',
  dashboardTeam: 'Choose the team to share it with, or share it another way.',
  tooManyTiles: 'A dashboard holds up to 20 reports.',
  scheduleDay: 'Choose a day of the week for a weekly email.',
  scheduleTeam: 'Choose the team to email, or send it to yourself.',
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  columns: 'Choose columns from the table the report reads.',
  measures: 'Choose from 1 to 10 things to count or add up.',
  groupBy: 'Choose up to 3 columns to group by.',
  timeGroup: 'Group by month, quarter or year only a column that holds a date or a time.',
  filters: 'Choose up to 10 filters.',
  filterDay: 'Choose a day from the list, for a column that holds a date or a time.',
  tileTarget: 'Only a headline figure can have a target.',
  oneBreakdown: 'Choose one breakdown at most.',
  oneFilter: 'Choose one filter at most.',
  minimumGroup: 'Enter a minimum group the same as or more than the threshold.',
  periodOrder: 'Enter an end date after the start date.',
} as const;

export type InsightMessage = (typeof insightMessages)[keyof typeof insightMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: InsightMessage) {
  return inOurWords(message);
}

/** What an equality monitoring report shows in place of a table with too few responses. */
export const withheldMessage = 'Too few responses to show this report. Choose a wider filter.';

/** The detail of each problem insight's routes answer, all 409. */
export const insightRefusals = {
  /** The run log found that this table, set against earlier runs, would reveal a small group (ADR 0032). */
  monitoringRefused:
    "This report can't be shown now, because it could be set against earlier reports to reveal a small group. Choose a wider filter.",
  archived: 'This report is archived. Make a new report to change or run it.',
  tileReport:
    'Choose warehouse reports that are not archived. Equality monitoring reports run on their own page.',
  tileChart:
    'One of the reports cannot be shown that way. A headline figure needs no groups, or one period of time. A heat map needs two groups.',
  notYourTeam: 'Choose a team you are in.',
  scheduleReport:
    'Only a warehouse report that is not archived can be emailed. Equality monitoring reports are run on their own page.',
  notYourDashboard: 'Only the person who made this dashboard can change or remove it.',
  kindFixed: "A report's kind can't be changed. Make a new report instead.",
  monitoringOnly: 'Run equality monitoring reports from the equality monitoring page.',
  notMonitoring: 'This is not an equality monitoring report. Run it from the reports page.',
  notPrepared: 'Only a prepared publication can be marked as submitted. Wait until it is prepared.',
} as const;
