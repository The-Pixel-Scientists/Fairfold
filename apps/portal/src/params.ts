// SPDX-License-Identifier: AGPL-3.0-or-later

import { idSchema } from '@pixel-scientists/domain';
import type { Params, SearchSchema } from '@pixel-scientists/ui';

/** Only a real id is a record's address, so `/organisations/new` and typing mistakes never reach its page. */
export function hasId(name: string): SearchSchema<Params> {
  return {
    safeParse: (input) =>
      idSchema.safeParse((input as Params)[name]).success
        ? { success: true, data: input as Params }
        : { success: false, error: null },
  };
}
