// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the label screens read and send. Bodies hold label and submission ids
// and a label's name and colour; the acting member comes from the session.

import { call } from '@pixel-scientists/domain/api';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  archiveLabel,
  changeLabelsInBulk,
  createLabel,
  createSavedView,
  deleteSavedView,
  listLabels,
  listMentionableMembers,
  listSavedViews,
  setOwners,
  updateLabel,
  updateSavedView,
} from '../../../contracts/index.ts';
import type { LabelColour, ViewInput } from '../../../contracts/index.ts';

export const loadLabels = () => call(listLabels, {});

export const changeLabelsOf = (
  submissionIds: readonly string[],
  add: readonly string[],
  remove: readonly string[],
) =>
  call(changeLabelsInBulk, {
    body: { submissionIds: [...submissionIds], add: [...add], remove: [...remove] },
  });

export const addLabel = (name: string, colour: LabelColour) =>
  call(createLabel, { body: { name, colour } });

export const editLabel = (labelId: string, name: string, colour: LabelColour, options: OpenedAt) =>
  call(updateLabel, { params: { labelId }, body: { name, colour } }, options);

export const archiveOne = (labelId: string) => call(archiveLabel, { params: { labelId } });

/** The members the server says may own this submission: those who can read applications. Never built in the browser. */
export const loadOwners = (submissionId: string) =>
  call(listMentionableMembers, { params: { submissionId } });

/** `ownerId` null clears the owner. The acting member comes from the session. */
export const changeOwnerOf = (submissionIds: readonly string[], ownerId: string | null) =>
  call(setOwners, { body: { submissionIds: [...submissionIds], ownerId } });

/** The funder's saved views of the submissions list, by name. */
export const loadViews = () => call(listSavedViews, {});

export const addView = (view: ViewInput) => call(createSavedView, { body: view });

/** Only the member who saved a view may change it. */
export const changeView = (viewId: string, view: ViewInput, options: OpenedAt) =>
  call(updateSavedView, { params: { viewId }, body: view }, options);

export const removeView = (viewId: string) => call(deleteSavedView, { params: { viewId } });
