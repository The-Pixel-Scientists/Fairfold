// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way to what applicants and grantees have asked for (#242), with how
// many asks wait, for the header of the submissions list and the grants
// register. It shows nothing while nothing waits.

import { Link, buttonClassName, useLoad } from '@pixel-scientists/ui';

import { APPLICANT_ASKS_PATH, loadAsks } from './ApplicantAsksPage.tsx';

export function AsksLink() {
  const { state } = useLoad(loadAsks);
  if (state.status !== 'ready') return null;
  const count = state.value.handovers.handovers.length + state.value.changes.requests.length;
  if (count === 0) return null;
  return (
    <Link to={APPLICANT_ASKS_PATH} className={buttonClassName()}>
      Asks from applicants ({String(count)})
    </Link>
  );
}
