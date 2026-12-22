// SPDX-License-Identifier: AGPL-3.0-or-later

import { chooseFormats } from '@pixel-scientists/domain/auth';
import { FormatsForm, PageHeader } from '@pixel-scientists/ui';

import { callApi } from '../../api.ts';
import { Section } from '../security/parts.tsx';

/** What a member chooses for their own screens. Emails and documents keep the funder's settings. */
export default function PreferencesPage() {
  return (
    <>
      <PageHeader
        title="Your preferences"
        description="How the console looks to you. Nobody else's screens change."
      />
      <div className="flex max-w-3xl flex-col gap-stack">
        <Section id="formats-section" title="Numbers, dates and times">
          <p className="text-body text-muted">
            Choose the country whose way of writing them you want to see, and to type amounts in.
            Emails and documents keep your organisation&rsquo;s.
          </p>
          <FormatsForm save={(formats) => callApi(chooseFormats, { body: { formats } })} />
        </Section>
      </div>
    </>
  );
}
