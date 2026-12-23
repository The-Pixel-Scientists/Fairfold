// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy tool's staff screens. The console opens the tool at one path,
// so this picks the screen from the search string and shows only the screens
// the member holds the permission for; the server still checks every request.

import { idSchema } from '@pixel-scientists/domain';
import { LoadingState, NotFoundPage, useSearch } from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { BreachPage } from './breaches/BreachPage.tsx';
import { BreachesPage } from './breaches/BreachesPage.tsx';
import { ConsentPage } from './consent/ConsentPage.tsx';
import { DpiaPage } from './dpia/DpiaPage.tsx';
import { DpiasPage } from './dpia/DpiasPage.tsx';
import { OverviewPage } from './overview/OverviewPage.tsx';
import { HoldPage } from './holds/HoldPage.tsx';
import { HoldsPage } from './holds/HoldsPage.tsx';
import { useRead, ZoneContext } from './hooks.ts';
import { loadTimeZone } from './loaders.ts';
import { useSections } from './PrivacySections.tsx';
import type { Section } from './PrivacySections.tsx';
import { views } from './paths.ts';
import type { View } from './paths.ts';
import { ProcessingPage } from './processing/ProcessingPage.tsx';
import { RequestPage } from './requests/RequestPage.tsx';
import { RequestsPage } from './requests/RequestsPage.tsx';
import { SettingsPage } from './settings/SettingsPage.tsx';

interface Address {
  view: View | undefined;
  id: string | undefined;
}

/** Anything but a known screen and a real id is not found, whatever else the address says. */
const searchSchema: SearchSchema<Address> = {
  safeParse(input) {
    const { view, id } = input as Record<string, unknown>;
    const knownView =
      view === undefined || (typeof view === 'string' && views.some((v) => v === view));
    const knownId =
      id === undefined ||
      id === 'new' ||
      (typeof id === 'string' && idSchema.safeParse(id).success);
    return knownView && knownId
      ? { success: true, data: { view: view as View | undefined, id: id } }
      : { success: false, error: null };
  },
};

/** The section a screen belongs to, so its link in the navigation is marked as the current one. */
const sectionOf: Record<View, Section> = {
  overview: 'overview',
  requests: 'requests',
  request: 'requests',
  consent: 'requests',
  holds: 'holds',
  hold: 'holds',
  breaches: 'breaches',
  breach: 'breaches',
  dpias: 'dpias',
  dpia: 'dpias',
  processing: 'processing',
  settings: 'settings',
};

export default function Privacy() {
  const search = useSearch(searchSchema);
  const allowed = useSections();
  const { state } = useRead(loadTimeZone);

  const view = search.success ? (search.data.view ?? allowed[0]?.view) : undefined;
  const id = search.success ? search.data.id : undefined;

  if (view === undefined || !allowed.some(({ view: section }) => section === sectionOf[view])) {
    return <NotFoundPage />;
  }

  let page: ReactNode = <NotFoundPage />;
  switch (view) {
    case 'overview':
      page = <OverviewPage />;
      break;
    case 'requests':
      page = <RequestsPage />;
      break;
    case 'request':
      if (id !== undefined && id !== 'new') page = <RequestPage requestId={id} />;
      break;
    case 'consent':
      if (id !== undefined && id !== 'new') page = <ConsentPage personId={id} />;
      break;
    case 'holds':
      page = <HoldsPage />;
      break;
    case 'hold':
      if (id !== undefined && id !== 'new') page = <HoldPage holdId={id} />;
      break;
    case 'breaches':
      page = <BreachesPage />;
      break;
    case 'breach':
      if (id !== undefined && id !== 'new') page = <BreachPage breachId={id} />;
      break;
    case 'dpias':
      page = <DpiasPage />;
      break;
    case 'dpia':
      if (id !== undefined) page = <DpiaPage dpiaId={id} />;
      break;
    case 'processing':
      page = <ProcessingPage />;
      break;
    case 'settings':
      page = <SettingsPage />;
      break;
  }

  return (
    <div className="flex flex-col gap-stack">
      {state.status === 'ready' ? (
        <ZoneContext.Provider value={state.value}>{page}</ZoneContext.Provider>
      ) : (
        <LoadingState label="Loading privacy" className="rounded-lg bg-surface" />
      )}
    </div>
  );
}
