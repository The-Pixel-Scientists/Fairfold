// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { RecordHistory } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import {
  getEventHistory,
  getMailingHistory,
  getPublicPageHistory,
  getStoryHistory,
  getTemplateHistory,
} from '../contracts/index.ts';

/** Who changed what on a mailing, and when, from the audit log. */
export function MailingHistory({ mailingId }: { mailingId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getMailingHistory, { params: { mailingId }, query }),
    [mailingId],
  );
  return <RecordHistory load={load} what="this mailing" />;
}

/** Who changed a mailing template, when, and what its words said before. */
export function TemplateHistory({ templateId }: { templateId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getTemplateHistory, { params: { templateId }, query }),
    [templateId],
  );
  return <RecordHistory load={load} what="this template" />;
}

/** Who changed a story, the consent behind it and its pictures, and when. */
export function StoryHistory({ storyId }: { storyId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getStoryHistory, { params: { storyId }, query }),
    [storyId],
  );
  return <RecordHistory load={load} what="this story" />;
}

/** Who changed an event and who came to it, and when. */
export function EventHistory({ eventId }: { eventId: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getEventHistory, { params: { eventId }, query }),
    [eventId],
  );
  return <RecordHistory load={load} what="this event" />;
}

const loadPageHistory = (query: RecordHistoryQuery) => call(getPublicPageHistory, { query });

/** Who changed or published the public page, and kept awards off it, and when. */
export function PublicPageHistory() {
  return <RecordHistory load={loadPageHistory} what="this page" />;
}
