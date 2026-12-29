// SPDX-License-Identifier: AGPL-3.0-or-later

import { isAuditAction } from '@pixel-scientists/domain/platform';
import { expect, it } from 'vitest';

import { engageAuditActions } from './audit.ts';

it('defines engage’s audit actions, every one engage.*', () => {
  expect(engageAuditActions).toEqual([
    'engage.mailing.created',
    'engage.mailing.changed',
    'engage.mailing.removed',
    'engage.mailing.queued',
    'engage.mailing.cancelled',
    'engage.mailing.retried',
    'engage.mailing_template.created',
    'engage.mailing_template.changed',
    'engage.mailing_template.removed',
    'engage.story.created',
    'engage.story.changed',
    'engage.story.removed',
    'engage.story.published',
    'engage.story.withdrawn',
    'engage.story_consent.recorded',
    'engage.story_consent.removed',
    'engage.story_consent.withdrawn',
    'engage.story_picture.added',
    'engage.story_picture.changed',
    'engage.story_picture.removed',
    'engage.public_page.changed',
    'engage.public_page.published',
    'engage.public_page.unpublished',
    'engage.public_page.award_held_back',
    'engage.public_page.award_listed',
    'engage.event.created',
    'engage.event.changed',
    'engage.event.removed',
    'engage.event.cancelled',
    'engage.event_attendee.added',
    'engage.event_attendee.changed',
    'engage.event_attendee.removed',
    'engage.service_link.created',
    'engage.service_link.key_changed',
    'engage.service_link.audience_chosen',
    'engage.service_link.stopped',
    'engage.service_link.ended',
    'engage.service_share.created',
    'engage.service_share.ended',
  ]);
  for (const action of engageAuditActions) expect(isAuditAction(action)).toBe(true);
});
