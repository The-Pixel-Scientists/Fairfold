// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which release this console is. The release build writes its tag to a file
// beside the app (infra/docker/web.Dockerfile), and nothing else does, so a
// development build has no version to show.

export const RELEASE_PATH = '/release.txt';

const TAG = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

/** The tag in what the server answered, such as `v1.1.0`. Null for the app's own page, which some servers give for a missing file. */
export function releaseIn(text: string): string | null {
  const tag = text.trim();
  return TAG.test(tag) ? tag : null;
}

let asked: Promise<string | null> | undefined;

/** Asked once for each page load: a release does not change under an open page. */
export function loadRelease(): Promise<string | null> {
  asked ??= fetch(RELEASE_PATH, { method: 'GET' })
    .then(async (response) => {
      // Read even when the file is missing: an answer nobody reads leaves the request open.
      const text = await response.text();
      return response.ok ? releaseIn(text) : null;
    })
    .catch(() => null);
  return asked;
}
