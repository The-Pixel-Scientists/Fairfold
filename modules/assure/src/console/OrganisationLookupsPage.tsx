// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useCan } from '@pixel-scientists/ui';

import { Gate, useParam } from './Gate.tsx';
import { RegistryPanel } from './RegistryPanel.tsx';
import { OrganisationRiskPanel } from './risk/RiskPanel.tsx';

/** Each part shows only to a member who may read it. */
function Parts({ organisationId }: { organisationId: string }) {
  const risk = useCan('assure.checklists.complete');
  const lookups = useCan('assure.lookup.read');
  return (
    <>
      {risk && <OrganisationRiskPanel organisationId={organisationId} />}
      {lookups && <RegistryPanel organisationId={organisationId} />}
    </>
  );
}

export default function OrganisationLookupsPage() {
  const organisationId = useParam('organisationId');
  return (
    <Gate permission={['assure.lookup.read', 'assure.checklists.complete']}>
      <PageHeader
        title="Registry details"
        description="This organisation's risk rating and signals, and what the charity and company registers say about it."
      />
      <Parts organisationId={organisationId} />
    </Gate>
  );
}
