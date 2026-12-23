// SPDX-License-Identifier: AGPL-3.0-or-later

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { YOUR_DATA_PATH, YOUR_DATA_REQUEST_PATH } from './paths.ts';

const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const yourDataRoutes: readonly RouteDefinition[] = [
  {
    path: YOUR_DATA_PATH,
    title: 'Your data and your rights',
    load: () => import('./YourDataPage.tsx'),
  },
  {
    path: YOUR_DATA_REQUEST_PATH,
    title: 'Your request',
    params: ids,
    load: () => import('./YourRequestPage.tsx'),
  },
];
