// SPDX-License-Identifier: AGPL-3.0-or-later

import { EmptyState, PageHeader, useLoad, useNavigate, WhenLoaded } from '@pixel-scientists/ui';

import { ClaimForm } from './ClaimForm.tsx';
import { loadInUse } from './loaders.ts';
import { Gate } from './Page.tsx';
import { claimPath, CLAIMS_PATH, VOLUNTEERS_PATH } from './paths.ts';

function Body() {
  const navigate = useNavigate();
  const { state, retry } = useLoad(loadInUse);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(settings) =>
        !settings.setUp ? (
          <EmptyState title="Volunteering is not set up yet">
            <p>
              Someone who may change Volunteers’ settings needs to set it up first. Then you can
              choose what a claim is for.
            </p>
          </EmptyState>
        ) : settings.rules.takesExpenses ? (
          <ClaimForm
            settings={settings}
            onSaved={({ id }) => {
              navigate(claimPath(id));
            }}
            onCancel={() => {
              navigate(CLAIMS_PATH);
            }}
          />
        ) : (
          <EmptyState title="Expenses are switched off">
            <p>
              Someone who may change Volunteers’ settings can switch them on, and choose what people
              can claim for.
            </p>
          </EmptyState>
        )
      }
    </WhenLoaded>
  );
}

export default function NewClaimPage() {
  return (
    <Gate permission="volunteers.expenses.check" title="Claim for a volunteer">
      <PageHeader
        title="Claim for a volunteer"
        description="For someone who cannot claim on the portal. It is checked and approved like any other claim."
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'Expenses', to: CLAIMS_PATH },
          { label: 'Claim for a volunteer' },
        ]}
      />
      <Body />
    </Gate>
  );
}
