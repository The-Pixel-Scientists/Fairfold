// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the submission pages, inside the funder's address. The
// list's filters and page travel in the search string, `search` below, and
// the detail page carries them back so "Submissions" returns to the same place.

export const SUBMISSIONS_PATH = '/submissions';

/** `search` is a string from searchOf(): empty, or starting with "?". */
export const submissionsPath = (search = '') => `${SUBMISSIONS_PATH}${search}`;

export const submissionPath = (submissionId: string, search = '') =>
  `${SUBMISSIONS_PATH}/${submissionId}${search}`;

/** An application a member fills in for an applicant, by the application's id. */
export const assistedPath = (applicationId: string) => `/assisted-applications/${applicationId}`;

/** Every conversation on a submission or grant, on a page of its own. */
export const conversationsPath = (submissionId: string) =>
  `${SUBMISSIONS_PATH}/${submissionId}/conversations`;

export const newConversationPath = (submissionId: string) =>
  `${conversationsPath(submissionId)}/new`;

export const conversationPath = (submissionId: string, conversationId: string) =>
  `${conversationsPath(submissionId)}/${conversationId}`;

/** The conversations waiting across every submission and grant. */
export const MESSAGES_WAITING_PATH = '/messages-waiting';

/** What a message is called on its conversation's page, for a link to lead to it. */
export const messageAnchor = (messageId: string) => `message-${messageId}`;

/** The message a change was asked for in, open in its conversation. */
export const messagePath = (
  submissionId: string,
  { conversationId, messageId }: { conversationId: string; messageId: string },
) => `${conversationPath(submissionId, conversationId)}#${messageAnchor(messageId)}`;
