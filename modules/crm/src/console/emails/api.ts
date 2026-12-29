// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The calls behind emails logged against records (#212), and how they read.

import { apiBasePath, call } from '@pixel-scientists/domain/api';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import {
  changeMailLog,
  getLoggedEmail,
  getMailLog,
  listGrantEmails,
  listPartyEmails,
  setLoggedEmailGrants,
  type AttachmentRefusal,
  type LoggedEmail,
  type MailLogChange,
  type MailLogProblem,
} from '../../contracts/index.ts';

export const EMAIL_LOGGING_PATH = '/crm/email-logging';
export const emailPath = (emailId: string) => `/crm/emails/${emailId}`;
export const emailFilePath = (emailId: string, fileId: string) =>
  `${apiBasePath}/console/crm/emails/${emailId}/files/${fileId}`;

export const loadMailLog = () => call(getMailLog, {});
export const saveMailLog = (body: MailLogChange) => call(changeMailLog, { body });
export const loadPartyEmails = (partyId: string, cursor?: string) =>
  call(listPartyEmails, { params: { partyId }, query: cursor === undefined ? {} : { cursor } });
export const loadGrantEmails = (applicationId: string, cursor?: string) =>
  call(listGrantEmails, {
    params: { applicationId },
    query: cursor === undefined ? {} : { cursor },
  });
export const loadEmail = (emailId: string) => call(getLoggedEmail, { params: { emailId } });
export const saveEmailGrants = (emailId: string, applicationIds: readonly string[]) =>
  call(setLoggedEmailGrants, {
    params: { emailId },
    body: { applicationIds: [...applicationIds] },
  });

/** Why a message was not logged, as the settings page says it. */
export const problemWords: Record<MailLogProblem, string> = {
  not_a_member: 'Not sent by a member of the team',
  unreadable: 'Could not be read as an email',
  nobody_matched: 'Nobody in it is in your records',
  logging_off: 'Logging was off',
};

/** Why an attachment was not kept. */
export const refusalWords: Record<AttachmentRefusal, string> = {
  too_large: 'Larger than 10 MB, so not kept',
  type_not_allowed: 'Not a type Fairfold keeps',
  wrong_extension: "Its name does not match what's in it",
  infected: 'A virus was found, so it was not kept',
  not_checked: 'Could not be checked for viruses, so not kept',
  bad_file_name: 'Its name could not be used',
  too_many: 'More than 20 attachments, so not kept',
};

export const roleWords: Record<LoggedEmail['parties'][number]['role'], string> = {
  from: 'From',
  to: 'To',
  cc: 'Copied',
  organisation: 'Organisation',
  chosen: 'Added by a member of the team',
};

export const matchWords: Record<LoggedEmail['grants'][number]['matchedBy'], string> = {
  link: 'A link to it is in the email',
  reference: 'Its reference is in the email',
  only_grant: 'The only grant of the people in it',
  staff: 'Added by a member of the team',
};

export const formatSent = (iso: string) =>
  dateFormatOf({
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/London',
  }).format(new Date(iso));
