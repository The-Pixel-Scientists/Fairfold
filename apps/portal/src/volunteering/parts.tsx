// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BreadcrumbItem } from '@pixel-scientists/ui';

import { homeCrumb, ReadPage } from '../party/parts.tsx';
import type { ReadPageProps } from '../party/parts.tsx';
import { VOLUNTEERING_PATH } from '../paths.ts';

const volunteeringCrumb: BreadcrumbItem = { label: 'Volunteering', to: VOLUNTEERING_PATH };

/** One of the signed-in volunteer's pages. Volunteering itself sits above the rest. */
export function VolunteerPage<T>({
  top = false,
  ...page
}: Omit<ReadPageProps<T>, 'breadcrumbs'> & { top?: boolean }) {
  return (
    <ReadPage
      {...page}
      breadcrumbs={[homeCrumb, ...(top ? [] : [volunteeringCrumb]), { label: page.title }]}
    />
  );
}
