// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Refusals the handlers make that the contracts' catalogue does not hold yet,
// in the words of docs/CONTENT-STYLE.md. None repeats a submitted value.

export const serverRefusals = {
  nameTaken: 'Another report has this name. Choose a different name.',
  changedElsewhere: 'Someone else changed this just now. Reload it and try again.',
  needsGrants: 'Equality monitoring reports need Grants. Ask a tenant admin to switch Grants on.',
  needsRecruitment:
    'This report counts candidates, which needs Recruitment. Ask a tenant admin to switch Recruitment on.',
  sourceOff: 'This report reads a tool that is switched off. Ask a tenant admin to switch it on.',
  sourceUnavailable: 'This table has no figures to report on yet. Choose another table.',
  sourceClosed:
    'Your role does not open the records this report reads. Ask a tenant admin if you need to see them.',
  columnUnavailable: 'This report uses a column that reports cannot read. Choose another column.',
  oneRound:
    'Choose one round, or one year of recruitment, for this report. Other filters are not available yet.',
  totalsOnly:
    'A year of recruitment has a total for each answer and no breakdown. Edit the report and choose no breakdown.',
  notSettled:
    'This round still has applicants waiting to hear. A breakdown by outcome or stage can be shown once every applicant has been told the decision. Until then, run the report with no breakdown.',
} as const;
