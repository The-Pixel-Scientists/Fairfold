// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The three settings pages share a header, and the tool's section tabs.

import { PageHeader } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { CaseSections, Gate } from '../Page.tsx';
import { ASSESSMENTS_PATH, CASE_SETTINGS_PATH, CASES_PATH, SERVICES_PATH } from '../paths.ts';

const pages = [
  { to: SERVICES_PATH, label: 'Services' },
  { to: ASSESSMENTS_PATH, label: 'Assessments' },
  { to: CASE_SETTINGS_PATH, label: 'Lists' },
] as const;

type Address = (typeof pages)[number]['to'];

export function SetUp({
  at,
  description,
  actions,
  children,
}: {
  at: Address;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const title = pages.find(({ to }) => to === at)?.label ?? 'Settings';
  return (
    <Gate permission="cases.settings.manage" title={title}>
      <PageHeader
        breadcrumbs={[{ label: 'Case Management', to: CASES_PATH }, { label: title }]}
        eyebrow="Case Management settings"
        title={title}
        description={description}
        {...(actions === undefined ? {} : { actions })}
      >
        <CaseSections />
      </PageHeader>
      {children}
    </Gate>
  );
}
