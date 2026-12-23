// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';

/**
 * A part of a page that the funder may not use. It is null when the API says
 * it is not there or not this person's. When it could not be read, it is null
 * and `missed` is called, so the page can say so rather than leave it out.
 */
export async function maybe<T>(answer: Promise<T>, missed: () => void): Promise<T | null> {
  try {
    return await answer;
  } catch (error) {
    if (!(error instanceof ProblemError && (error.status === 403 || error.status === 404))) {
      missed();
    }
    return null;
  }
}
