// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a person's page in CRM: the way to their consent history. The history
// itself is a sensitive read, recorded each time it is opened, so the page
// links to it rather than reading it on every visit.

import { Link, Panel } from '@pixel-scientists/ui';

import { viewPath } from './paths.ts';

export function PersonConsentPanel({ personId }: { personId: string }) {
  return (
    <Panel title="Consent">
      <p className="text-body text-muted">
        Every choice this person made about what they hear from you, with the privacy notice they
        were shown. Opening it is recorded.{' '}
        <Link to={viewPath('consent', personId)}>See their consent history</Link>
      </p>
    </Panel>
  );
}
