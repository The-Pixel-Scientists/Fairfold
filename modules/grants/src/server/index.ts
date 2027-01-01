// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's server entry point (ADR 0016). `grantsHandlers` is for
// apps/api/src/modules.ts alone, which registers the routes.
// `grantsSubjectRules` is for the platform's audit writer alone. `grantsWarehouse`
// feeds the warehouse snapshot. `grantsSubjectData` serves subject access.
// `grantsErasure` serves erasure. `grantsRepoint` is grants' entry in the party re-point registry, registered whether or not a tenant has grants on. `readApplicantContact` is for assure's duplicate flags. `grantsTimelineReads` is for crm's timeline. `monitoringCounts` and `monitoringRounds` serve insight's reports. `publicationThreeSixtyGiving` and `publicationFigures` serve insight's publication preparation job. `sendReleaseEmail` is for the worker's release email job alone. `sendMessageNotification` is for the worker's message notification job alone. `scanReminders` and `sendReminder` are for the worker's reminder jobs alone. `votersToEmail`, `sendVoterLink` and `forgetVoters` are for the worker's jobs on votes alone, and `publicVoteHandlers` for the voting page's routes. `refereesToRemind` and `remindReferee` are for the worker's reminders to referees alone. `boardPackRequestHandlers`, `replayBoardPack` and `makeBoardPack` serve the board pack routes and job (S12-78), and `csvExportHandlers` and `makeCsvExport` the saved view CSV export (S12-49).

export {
  colleagueChange,
  ownApplicationChange,
  reportDraftChange,
  reportDueDateChange,
  submissionChange,
  submissionFieldsChange,
} from './last-change.ts';
export { moneyChange } from './finance/handlers.ts';
export { emailTemplatesChange, roundPartChange } from './programme/changed.ts';
export { auditResultChange } from './audits/handlers.ts';
export { documentHostsChange } from './documents/hosts.ts';
export { reviewScoresChange } from './assessment/reviews.ts';
export { voteOrderChange } from './votes/read.ts';
export { reviewKindChange } from './programme/stages.ts';
export {
  grantsHandlers,
  grantsResolvers,
  type AssessmentDependencies,
  type BoardDecisions,
  type CaseDependencies,
  type ConfigHistoryRow,
  type DecisionDependencies,
  type GrantsContext,
  type GrantsDependencies,
  type GrantsPayments,
  type ReportFigures,
  type MailSender,
  type MessageDependencies,
  type NoteDependencies,
  type NotesPlatform,
  type ReferenceDependencies,
  type RefereeEmail,
  type ReminderDependencies,
  type TemplateDependencies,
  type ViewDependencies,
  type VoteDependencies,
  type GrantsTasks,
  applicationTasksAbout,
} from './routes.ts';
export {
  resolveViewForViewer,
  type ResolvedView,
  type Unusable,
  type Viewer,
} from './views/resolve.ts';
export {
  sendReleaseEmail,
  type ReleaseEmailDependencies,
  type ReleaseEmailJob,
  type ReleaseEmailOutcome,
} from './decisions/job.ts';
export {
  sendMessageNotification,
  type MessageNotificationDependencies,
  type MessageNotificationJob,
  type MessageNotificationOutcome,
} from './messages/job.ts';
export { attachmentTarget } from './attachments/upload.ts';
export { historicTarget } from './documents/handlers.ts';
export { databaseNow, scanReminders, type QueueReminder } from './reminders/scan.ts';
export {
  sendReminder,
  type ReminderSendDependencies,
  type ReminderSendJob,
  type ReminderSendOutcome,
} from './reminders/send.ts';
export {
  forgetVoters,
  sendVoterLink,
  votersToEmail,
  type LinksTo,
  type VoteEmailDependencies,
} from './votes/job.ts';
export {
  publicVoteHandlers,
  type CastCode,
  type JoinCode,
  type PublicVoteDependencies,
} from './votes/public.ts';
export {
  refereesToRemind,
  remindReferee,
  type RefereeReminderDependencies,
} from './references/remind.ts';
export { applicantRefereeHandlers } from './references/referee.ts';
export type { RefereeLink } from './references/referee.ts';
export { sendTemplateEmail, type SendChecked, type TemplateEmail } from './email/index.ts';
export { contactGrants } from './contact-grants.ts';
export { readApplicantContact, type ApplicantContact } from './applicant-contact.ts';
export { grantsSubjectRules } from './audit.ts';
export { grantsTimelineItems, grantsTimelineReads } from './timeline-reads.ts';
export { organisationFigures, type OrganisationFigures } from './organisation-figures.ts';
export {
  financialYearOf,
  type GrantMakingProgramme,
  type GrantMakingYear,
} from './finance/register.ts';
export {
  readOverdueReports,
  readRiskFacts,
  type OverdueReport,
  type RiskFacts,
} from './risk-facts.ts';
export { grantsSearch } from './search/index.ts';
// For a module that keeps a programme's id, such as impact: whether the tenant has the programme, and the programmes to choose from.
export { programmeExists, programmeTitles } from './programme/read.ts';
export {
  countPublicAwards,
  listPublicAwards,
  type PublicAward,
  type PublicAwardFilter,
} from './export/public-awards.ts';
// For a module that keeps an application's id, such as impact: the programme of a submission the tenant has.
export { reportTitles, sentReports, type SentReport } from './reports/published.ts';
export { submissionProgramme } from './submissions/programme.ts';
export { applicationForProfile } from './applications/for-profile.ts';
export { organisationStandings } from './standings.ts';
export { applicantParties, grantLabels, ownGrant, type OwnGrant } from './award/grantee.ts';
export {
  monitoringCounts,
  monitoringRounds,
  type MonitoringCounts,
  type MonitoringRounds,
} from './monitoring/aggregate.ts';
export {
  announcedAwards,
  publicationFigures,
  publicationThreeSixtyGiving,
  type AnnouncedAward,
  type PublicationFigure,
  type PublicationFigures,
  type PublicationPeriod,
  type PublicationThreeSixtyGiving,
} from './export/publication.ts';
export { baseConverter, type BaseConverter } from './currency.ts';
export { grantsWarehouse } from './warehouse.ts';
export { applicationsForFigures } from './warehouse-tables.ts';
export { scoresOpenTo } from './assessment/withheld.ts';
export { tellOfInterest } from './assessment/interests.ts';
export { triageProposals } from './triage/proposals.ts';
export { grantsErasure } from './erasure.ts';
export { grantsRepoint } from './party-repoint.ts';
export { grantsSubjectData } from './subject-data.ts';
export { boardPackRequestHandlers, replayBoardPack } from './board-pack/request.ts';
export { makeBoardPack, type BoardPackJob, type BoardPackOutcome } from './board-pack/job.ts';
export type {
  BoardPackDependencies,
  BoardPackJobDependencies,
  BoardPackRequest,
} from './board-pack/context.ts';
export type { BoardPackBlock, BoardPackModel } from './board-pack/sections.ts';
export { csvExportHandlers, CSV_EXPORT_KIND } from './csv-export/request.ts';
export { makeCsvExport, type CsvExportJob, type CsvExportOutcome } from './csv-export/job.ts';
export type {
  CsvExportDependencies,
  CsvExportJobDependencies,
  CsvExportRequest,
} from './csv-export/context.ts';
export { historyImports } from './history/listed.ts';
export { grantsApprovalKinds } from './award/approvals.ts';
export {
  grantsLedger,
  type GrantsLedger,
  type LedgerCommitment,
  type LedgerGrant,
  type LedgerRepayment,
} from './finance/ledger.ts';
export { awardFunding, type AwardFlow, type AwardFunding } from './finance/funding.ts';
export { grantsOwed, type OwedGrant, type RepayableGrant } from './finance/owed.ts';
