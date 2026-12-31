// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import type { SameNumber } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { submissionPath } from './paths.ts';

/** Another organisation with the same registered number, and what it did, for whoever decides (#1116). */
export function SameNumberNote({ other }: { other: SameNumber }) {
  return (
    <p className="wrap-anywhere">
      {other.name} has the same number, {other.identifier}.
      {other.submissionId !== null && (
        <>
          {' '}
          It has <Link to={submissionPath(other.submissionId)}>applied to this round too</Link>.
        </>
      )}
      {other.waitUntil !== null &&
        ` It was declined, and cannot apply again until ${formatDate(other.waitUntil)}.`}
    </p>
  );
}
