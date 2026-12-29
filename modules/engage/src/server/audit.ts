// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027). A mailing is
// the funder's own message to many people, and its events hold ids, states
// and counts; who it went to is each delivery row, which a person's subject
// access reads. A story's events are about the story, and who is in it is
// each consent row. A consent's events are about the person the row names,
// read in the request's transaction, never taken from the request. See the
// party module's audit.ts for the rules the platform applies.

import type { EngageAuditAction } from '../contracts/index.ts';
import { engageDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const mailing: SubjectRule = { none: "The funder's own message to many people, not one person." };
const story: SubjectRule = {
  none: 'A story as a whole; each person in it is a consent row with its own events.',
};

/** The consent's person. A removal is recorded before the row goes. */
const consent: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await engageDb(tx)
        .selectFrom('engage.story_consent')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

const picture: SubjectRule = {
  none: 'A picture in a story; who can be recognised in it is a consent row with its own events.',
};
const publicPage: SubjectRule = {
  none: "The funder's own public page, and its choice of which awards the page lists.",
};

const event: SubjectRule = {
  none: 'An event as a whole; each person at it is an attendance row with its own events.',
};

/** The attendance row's person. A removal is recorded before the row goes. */
const attendee: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await engageDb(tx)
        .selectFrom('engage.event_attendee')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

const mailingService: SubjectRule = {
  none: "The funder's link to its mailing service, and which lists go there; who went is each service person row.",
};

export const engageSubjectRules: Readonly<Record<EngageAuditAction, SubjectRule>> = {
  'engage.mailing.created': mailing,
  'engage.mailing.changed': mailing,
  'engage.mailing.removed': mailing,
  'engage.mailing.queued': mailing,
  'engage.mailing.cancelled': mailing,
  'engage.mailing.retried': mailing,
  'engage.mailing_template.created': mailing,
  'engage.mailing_template.changed': mailing,
  'engage.mailing_template.removed': mailing,
  'engage.story.created': story,
  'engage.story.changed': story,
  'engage.story.removed': story,
  'engage.story.published': story,
  'engage.story.withdrawn': story,
  'engage.story_consent.recorded': consent,
  'engage.story_consent.removed': consent,
  'engage.story_consent.withdrawn': consent,
  'engage.story_picture.added': picture,
  'engage.story_picture.changed': picture,
  'engage.story_picture.removed': picture,
  'engage.public_page.changed': publicPage,
  'engage.public_page.published': publicPage,
  'engage.public_page.unpublished': publicPage,
  'engage.public_page.award_held_back': publicPage,
  'engage.public_page.award_listed': publicPage,
  'engage.event.created': event,
  'engage.event.changed': event,
  'engage.event.removed': event,
  'engage.event.cancelled': event,
  'engage.event_attendee.added': attendee,
  'engage.event_attendee.changed': attendee,
  'engage.event_attendee.removed': attendee,
  'engage.service_link.created': mailingService,
  'engage.service_link.key_changed': mailingService,
  'engage.service_link.audience_chosen': mailingService,
  'engage.service_link.stopped': mailingService,
  'engage.service_link.ended': mailingService,
  'engage.service_share.created': mailingService,
  'engage.service_share.ended': mailingService,
};
