// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where each portal page lives. Pages link to each other by these, never by a
 * typed string. The first two are outside any funder's address; the rest are
 * inside it, so each one is written without the `/<slug>` in front.
 */
export const HOME_PATH = '/';
export const HOW_APPLYING_WORKS_PATH = '/how-applying-works';

export const SIGN_UP_PATH = '/sign-up';
export const CHECK_EMAIL_PATH = '/sign-up/check-email';
export const COMPLETE_SIGN_UP_PATH = '/sign-up/complete';
export const SIGN_IN_PATH = '/sign-in';
export const FORGOT_PASSWORD_PATH = '/forgot-password';
export const PASSWORD_RESET_SENT_PATH = '/forgot-password/sent';
export const RESET_PASSWORD_PATH = '/reset-password';
export const SIGNED_OUT_PATH = '/signed-out';
export const ENTER_CODE_PATH = '/enter-code';

export const ACCOUNT_PATH = '/account';
export const EMAIL_CHANGE_PATH = '/email-change';

export const PROFILE_PATH = '/profile';
export const ORGANISATIONS_PATH = '/organisations';
export const ADD_ORGANISATION_PATH = '/organisations/new';
export const ORGANISATION_PATH = '/organisations/:organisationId';
export const FUTURE_FUNDING_PATH = '/future-funding';

export const OPEN_GRANTS_PATH = '/open-grants';
export const OPEN_GRANT_PATH = '/open-grants/:roundId';
/** Which of the open grants fit a visitor, worked out in their browser. */
export const WHICH_GRANT_PATH = '/which-grant';
export const WHAT_WE_FUND_PATH = '/what-we-fund';
export const FUNDED_STORIES_PATH = '/what-we-fund/stories';
export const FUNDED_STORY_PATH = '/what-we-fund/stories/:storyId';
export const FORM_RESPONSES_PATH = '/form-responses';

/** The open volunteering roles, for anyone. */
export const VOLUNTEER_ROLES_PATH = '/volunteer';
export const VOLUNTEER_ROLE_PATH = '/volunteer/:roleId';
/** A volunteer's own pages, once signed in. */
export const VOLUNTEERING_PATH = '/volunteering';
export const VOLUNTEER_APPLY_PATH = '/volunteering/apply/:roleId';
export const VOLUNTEER_SHIFTS_PATH = '/volunteering/shifts';
export const VOLUNTEER_HOURS_PATH = '/volunteering/hours';
export const VOLUNTEER_EXPENSES_PATH = '/volunteering/expenses';

/** The jobs being advertised, for anyone. */
export const JOBS_PATH = '/jobs';
export const JOB_PATH = '/jobs/:vacancyId';
/** Someone's own job applications, once signed in. */
export const JOB_APPLICATIONS_PATH = '/job-applications';
export const JOB_APPLY_PATH = '/job-applications/apply/:vacancyId';
export const JOB_APPLICATION_PATH = '/job-applications/:candidateId';
export const JOB_EQUALITY_PATH = '/job-applications/:candidateId/equality';

/** What membership costs and gives, for anyone, and the members who chose to be found. */
export const MEMBERSHIP_PATH = '/membership';
export const PUBLIC_DIRECTORY_PATH = '/membership/directory';
/** A member's own pages, once signed in. */
export const MY_MEMBERSHIP_PATH = '/my-membership';
export const MEMBERSHIP_JOIN_PATH = '/my-membership/join/:gradeId';
export const MEMBER_EVENTS_PATH = '/my-membership/events';
export const MEMBER_DEVELOPMENT_PATH = '/my-membership/development';
export const MEMBER_DIRECTORY_PATH = '/my-membership/directory';
export const MEMBER_ENTRY_PATH = '/my-membership/directory/:memberId';

export const PROGRAMMES_PATH = '/programmes';
export const PROGRAMME_PATH = '/programmes/:roundId';
export const START_APPLICATION_PATH = '/programmes/:roundId/start';
export const QUESTIONS_PATH = '/programmes/:roundId/questions';
export const APPLICATIONS_PATH = '/applications';
export const APPLICATION_PATH = '/applications/:applicationId';
export const ELIGIBILITY_PATH = '/applications/:applicationId/eligibility';
export const SECTION_PATH = '/applications/:applicationId/sections/:sectionId';
export const BUDGET_PATH = '/applications/:applicationId/budget';
export const REFEREES_PATH = '/applications/:applicationId/referees';
export const COUNTRIES_PATH = '/applications/:applicationId/countries';
export const COPY_ANSWERS_PATH = '/applications/:applicationId/copy-answers';
export const CHECK_PATH = '/applications/:applicationId/check';
export const SUBMITTED_PATH = '/applications/:applicationId/submitted';
export const OUTCOME_PATH = '/applications/:applicationId/outcome';
export const SENT_PATH = '/applications/:applicationId/sent';
export const MONITORING_PATH = '/applications/:applicationId/monitoring';
export const MESSAGES_PATH = '/applications/:applicationId/messages';
export const NEW_CONVERSATION_PATH = '/applications/:applicationId/messages/new';
export const CONVERSATION_PATH = '/applications/:applicationId/messages/:conversationId';
export const REPORTS_PATH = '/applications/:applicationId/progress-reports';
export const REPORT_PATH = '/applications/:applicationId/progress-reports/:reportId';
export const AGREEMENT_PATH = '/applications/:applicationId/agreement';
export const SPEND_PATH = '/applications/:applicationId/spend';
export const FIGURES_PATH = '/applications/:applicationId/figures';
export const GRANT_PATH = '/applications/:applicationId/grant';
export const PEOPLE_PATH = '/applications/:applicationId/people';
export const CHANGES_PATH = '/applications/:applicationId/changes';

/**
 * Add an organisation. With a round, saving it goes back to that round's
 * "Who is applying?" page rather than to Your organisations.
 */
export function addOrganisationPath(forRoundId?: string): string {
  return forRoundId === undefined
    ? ADD_ORGANISATION_PATH
    : `${ADD_ORGANISATION_PATH}?for=${encodeURIComponent(forRoundId)}`;
}

/** The path of one organisation's page, from its id. */
export function organisationPath(organisationId: string): string {
  return `${ORGANISATIONS_PATH}/${encodeURIComponent(organisationId)}`;
}

const segment = encodeURIComponent;

/** The public page for one open round, from the round's id. */
export function openGrantPath(roundId: string): string {
  return `${OPEN_GRANTS_PATH}/${segment(roundId)}`;
}

export function volunteerRolePath(roleId: string): string {
  return `${VOLUNTEER_ROLES_PATH}/${segment(roleId)}`;
}

export function volunteerApplyPath(roleId: string): string {
  return `${VOLUNTEERING_PATH}/apply/${segment(roleId)}`;
}

export function jobPath(vacancyId: string): string {
  return `${JOBS_PATH}/${segment(vacancyId)}`;
}

export function jobApplyPath(vacancyId: string): string {
  return `${JOB_APPLICATIONS_PATH}/apply/${segment(vacancyId)}`;
}

export function jobApplicationPath(candidateId: string): string {
  return `${JOB_APPLICATIONS_PATH}/${segment(candidateId)}`;
}

export function jobEqualityPath(candidateId: string): string {
  return `${jobApplicationPath(candidateId)}/equality`;
}

export function membershipJoinPath(gradeId: string): string {
  return `${MY_MEMBERSHIP_PATH}/join/${segment(gradeId)}`;
}

/** One development year's page. Without a year, the one they are in. */
export function memberDevelopmentPath(year?: number): string {
  return year === undefined
    ? MEMBER_DEVELOPMENT_PATH
    : `${MEMBER_DEVELOPMENT_PATH}?year=${String(year)}`;
}

/** The development page, with an event they were at ready to log. */
export function logEventPath(eventId: string): string {
  return `${MEMBER_DEVELOPMENT_PATH}?event=${segment(eventId)}`;
}

/** What the directory says of one membership. */
export function memberEntryPath(memberId: string): string {
  return `${MEMBER_DIRECTORY_PATH}/${segment(memberId)}`;
}

/** The path of one programme's round, from the round's id. */
export function programmePath(roundId: string): string {
  return `${PROGRAMMES_PATH}/${segment(roundId)}`;
}

export function startApplicationPath(roundId: string): string {
  return `${programmePath(roundId)}/start`;
}

/** Every question a round asks, to read before starting. */
export function questionsPath(roundId: string): string {
  return `${programmePath(roundId)}/questions`;
}

/** The path of one application, from its id. The pages below it are written from this. */
export function applicationPath(applicationId: string): string {
  return `${APPLICATIONS_PATH}/${segment(applicationId)}`;
}

export function eligibilityPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/eligibility`;
}

export function sectionPath(applicationId: string, sectionId: string): string {
  return `${applicationPath(applicationId)}/sections/${segment(sectionId)}`;
}

/**
 * A section's address as "Check your answers" links to it, so that saving the
 * section goes back there and not on to the next one.
 */
export const fromCheck = (path: string): string => `${path}?from=check`;

/** Whether the page was opened from "Check your answers". */
export const cameFromCheck = (search: string): boolean =>
  new URLSearchParams(search).get('from') === 'check';

export function checkPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/check`;
}

export function submittedPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/submitted`;
}

/** The page that tells the applicant a released decision. */
export function outcomePath(applicationId: string): string {
  return `${applicationPath(applicationId)}/outcome`;
}

/** The page that reads back what was sent, as it was sent. */
export function sentPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/sent`;
}

/** The optional equality monitoring step, after an application is sent. */
export function monitoringPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/monitoring`;
}

/** The conversations between the applicant and the funder about one application. */
export function messagesPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/messages`;
}

export function newConversationPath(applicationId: string): string {
  return `${messagesPath(applicationId)}/new`;
}

/** One conversation. The funder's emails link here. */
export function conversationPath(applicationId: string, conversationId: string): string {
  return `${messagesPath(applicationId)}/${conversationId}`;
}

/** The project budget an applicant gives, where the round asks for one. */
export function budgetPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/budget`;
}

/** The countries an applicant gives, where the round asks for them. */
export function countriesPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/countries`;
}

/** Who the applicant of one application names to give a reference. */
export function refereesPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/referees`;
}

/** Copying answers into an application from another of the same applicant's. */
export function copyAnswersPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/copy-answers`;
}

/** The agreement a funder offers with an award, to read and accept. */
export function agreementPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/agreement`;
}

/** What a grantee has spent against its budget. */
export function spendPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/spend`;
}

export function figuresPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/figures`;
}

/** One award at a glance: what is due, and everything sent to the funder about it. */
export function grantPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/grant`;
}

/** Who works on an application: its applicant and the colleagues they invited (#242). */
export function peoplePath(applicationId: string): string {
  return `${applicationPath(applicationId)}/people`;
}

/** A grantee's asks to change their grant, and the funder's answers (#242). */
export function changesPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/changes`;
}

/** The progress reports a grant owes the funder. */
export function reportsPath(applicationId: string): string {
  return `${applicationPath(applicationId)}/progress-reports`;
}

/** One progress report, on a page of its own. */
export function reportPath(applicationId: string, reportId: string): string {
  return `${reportsPath(applicationId)}/${reportId}`;
}

/** One of the stories on the funder's public page. */
export function fundedStoryPath(storyId: string): string {
  return `${FUNDED_STORIES_PATH}/${segment(storyId)}`;
}
