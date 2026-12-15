// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadNewMailing } from './loaders.ts';
import { MailingForm } from './MailingForm.tsx';
import { Gate } from './Page.tsx';
import { ENGAGE_PATH } from './paths.ts';

function NewMailing() {
  const { state, retry } = useLoad(loadNewMailing);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Communications', to: ENGAGE_PATH }, { label: 'New mailing' }]}
        title="New mailing"
        description="Save a draft as soon as it has a name. Nothing is sent until you choose to send it."
      />
      <WhenLoaded state={state} label="Loading lists and segments" retry={retry}>
        {({ options, templates }) => <MailingForm options={options} templates={templates} />}
      </WhenLoaded>
    </>
  );
}

export default function NewMailingPage() {
  return (
    <Gate permission="engage.mailings.manage" title="New mailing">
      <NewMailing />
    </Gate>
  );
}
