// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useCan, useLoad } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import { ChecklistResponses } from './checklists/ResponsePanel.tsx';
import { FlagsPanel } from './duplicates/FlagsPanel.tsx';
import { Gate, useParam } from './Gate.tsx';
import { loadApplicationRisk } from './loaders.ts';
import { CHECKS_PATH } from './paths.ts';
import { ApplicationRiskPanel } from './risk/RiskPanel.tsx';

const DESCRIPTION = 'Risk signals, possible duplicates and checklist answers for this application.';

/** The heading before the application's names have loaded, and for someone who can't read them. */
function Plain() {
  return <PageHeader title="Due diligence" description={DESCRIPTION} />;
}

/** Names whose application this is (#314), from the same read the risk panel makes. */
function Named({ applicationId }: { applicationId: string }) {
  const load = useMemo(() => () => loadApplicationRisk(applicationId), [applicationId]);
  const { state } = useLoad(load);
  if (state.status !== 'ready') return <Plain />;
  const { organisationName: name, roundName: round } = state.value;
  return (
    <PageHeader
      breadcrumbs={[{ label: 'Checks', to: CHECKS_PATH }, { label: name ?? 'Due diligence' }]}
      title={name === null ? 'Due diligence' : `Due diligence: ${name}`}
      description={
        round === ''
          ? DESCRIPTION
          : `The application to ${round}: its risk signals, possible duplicates and checklist answers.`
      }
    />
  );
}

/** Assure's view of one application: its advisory flags and its checklist answers. */
export default function ApplicationPage() {
  const applicationId = useParam('applicationId');
  const completes = useCan('assure.checklists.complete');
  return (
    <Gate permission={['assure.duplicates.review', 'assure.checklists.complete']}>
      {completes ? <Named applicationId={applicationId} /> : <Plain />}
      {completes && <ApplicationRiskPanel applicationId={applicationId} />}
      <FlagsPanel applicationId={applicationId} />
      <ChecklistResponses applicationId={applicationId} />
    </Gate>
  );
}
