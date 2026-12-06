// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadMailingPage } from './loaders.ts';
import { MailingForm } from './MailingForm.tsx';
import { Gate, useParam } from './Page.tsx';
import { ENGAGE_PATH, mailingPath } from './paths.ts';

function EditMailing({ mailingId }: { mailingId: string }) {
  const { state, retry } = useLoad(loadMailingPage, mailingId);
  const mailing = state.status === 'ready' ? state.value.mailing : null;
  return (
    <>
      <PageHeader
        breadcrumbs={
          mailing
            ? [
                { label: 'Communications', to: ENGAGE_PATH },
                { label: mailing.name, to: mailingPath(mailing.id) },
                { label: 'Edit' },
              ]
            : undefined
        }
        title="Edit mailing"
      />
      <WhenLoaded state={state} label="Loading the mailing" retry={retry}>
        {(loaded) => <MailingForm mailing={loaded.mailing} options={loaded.options} />}
      </WhenLoaded>
    </>
  );
}

export default function EditMailingPage() {
  return (
    <Gate permission="engage.mailings.manage" title="Edit mailing">
      <EditMailing mailingId={useParam('mailingId')} />
    </Gate>
  );
}
