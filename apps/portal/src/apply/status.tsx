// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An application's status as the applicant reads it, the same on every page.
// The words are the funder's own where it has set them, and the shipped ones
// otherwise, read in one place so the list, the application and the outcome
// never disagree.

import type { ApplicantStatus } from '@pixel-scientists/grants/contracts';
import { Tag, useWording } from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useCallback } from 'react';

const tones: Record<ApplicantStatus, TagTone> = {
  in_progress: 'info',
  submitted: 'info',
  under_review: 'info',
  awarded: 'success',
  closed: 'neutral',
  waitlisted: 'warning',
  not_funded: 'neutral',
  withdrawn: 'neutral',
};

/** The funder's own word for a status (its Wording settings), or the shipped one. */
export function useStatusWord(): (status: ApplicantStatus) => string {
  const word = useWording();
  return useCallback((status: ApplicantStatus) => word(`status.${status}`), [word]);
}

/** A status in words alone, for inside a sentence or a list of details. */
export function StatusWord({ status }: { status: ApplicantStatus }) {
  return useStatusWord()(status);
}

export function StatusTag({ status }: { status: ApplicantStatus }) {
  const statusWord = useStatusWord();
  return <Tag tone={tones[status]}>{statusWord(status)}</Tag>;
}
