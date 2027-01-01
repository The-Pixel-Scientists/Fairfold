// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the 360Giving section reads and sends. Defined once, here, so a hook
// reads again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  get360GivingExport,
  getPublisherSetting,
  list360GivingScopes,
  savePublisherSetting,
} from '../../contracts/index.ts';
import type { PublisherSettingInput, ThreeSixtyGivingQuery } from '../../contracts/index.ts';

export const loadPublisher = () => call(getPublisherSetting, {}).then((answer) => answer.publisher);

export const savePublisher = (body: PublisherSettingInput, options: OpenedAt) =>
  call(savePublisherSetting, { body }, options);

export const loadExport = (query: ThreeSixtyGivingQuery) => call(get360GivingExport, { query });

/** The programmes and rounds a file can cover, for anyone who may export, whether or not they manage programmes. */
export const loadScopes = () => call(list360GivingScopes, {});
