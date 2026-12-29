// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import { getSigningSetting, setSigningSetting } from '../../contracts/index.ts';
import type { SigningSettingInput } from '../../contracts/index.ts';

export const loadSigningSetting = () => call(getSigningSetting, {});

export const saveSigningSetting = (
  body: SigningSettingInput,
  options: { readonly openedAt?: string },
) => call(setSigningSetting, { body }, options);
