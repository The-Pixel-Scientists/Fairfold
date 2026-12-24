// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The portal's sections (ADR 0016): one entry for each tool an applicant can
// use. Adding a tool means one entry here. A tool's code loads only when one
// of its addresses is first opened.

import { modules, permissions } from '@pixel-scientists/domain/platform';
import type { Permission, ReadyModuleId } from '@pixel-scientists/domain/platform';
import { hasPermission } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

import { BOARD_PATH } from '../board/paths.ts';
import { YOUR_DATA_PATH } from '../your-data/paths.ts';
import {
  APPLICATIONS_PATH,
  FORM_RESPONSES_PATH,
  JOB_APPLICATIONS_PATH,
  MY_MEMBERSHIP_PATH,
  PROFILE_PATH,
  VOLUNTEERING_PATH,
} from '../paths.ts';

export interface PortalModule {
  id: 'party' | ReadyModuleId;
  /** What the section is called. */
  label: string;
  /** One plain line on what the person can do there. */
  description: string;
  /** Where the section opens, inside the funder's address. */
  path: string;
  /** Shows the section only to someone who holds this. Without it, any of the tool's portal permissions will do. */
  permission?: Permission;
  /** Imports the tool's portal package. */
  load: () => Promise<unknown>;
}

export const grantsModule: PortalModule = {
  id: 'grants',
  label: modules.grants.label,
  description: 'Start or continue an application.',
  path: APPLICATIONS_PATH,
  load: () => import('@pixel-scientists/grants/portal'),
};

export const formsModule: PortalModule = {
  id: 'forms',
  label: 'Your forms',
  description: 'Read the forms you have answered.',
  path: FORM_RESPONSES_PATH,
  load: () => import('@pixel-scientists/forms/portal'),
};

/** For people who sit on one of the funder's groups (#394, ADR 0069). Every applicant may take up an invitation, so that alone does not show it. */
export const boardModule: PortalModule = {
  id: 'governance',
  label: 'Your board',
  description: 'Read your meeting packs, minutes and policies, and keep your interests up to date.',
  path: BOARD_PATH,
  permission: 'governance.boards.attend',
  load: () => import('@pixel-scientists/governance/portal'),
};

export const volunteersModule: PortalModule = {
  id: 'volunteers',
  label: 'Volunteering',
  description: 'Find a role, choose shifts, and record your hours and expenses.',
  path: VOLUNTEERING_PATH,
  load: () => import('@pixel-scientists/volunteers/portal'),
};

export const peopleModule: PortalModule = {
  id: 'people',
  label: 'Job applications',
  description: 'See where your applications stand, choose an interview time and answer an offer.',
  path: JOB_APPLICATIONS_PATH,
  load: () => import('@pixel-scientists/people/portal'),
};

export const membershipModule: PortalModule = {
  id: 'membership',
  label: 'Membership',
  description: 'Join or renew, book events, and record your professional development.',
  path: MY_MEMBERSHIP_PATH,
  load: () => import('@pixel-scientists/membership/portal'),
};

/** For anyone signed in, about the data the funder holds on them (#398, ADR 0070). */
export const yourDataModule: PortalModule = {
  id: 'privacy',
  label: 'Your data and your rights',
  description: 'Ask to see, correct or delete what the funder holds about you.',
  path: YOUR_DATA_PATH,
  permission: 'privacy.requests.send',
  load: () => import('@pixel-scientists/privacy/portal'),
};

/** In the order the front door shows them, which never changes as tools are switched on. */
export const portalModules: readonly PortalModule[] = [
  {
    id: 'party',
    label: 'Your details and organisations',
    description: 'Keep your details and your organisations up to date.',
    path: PROFILE_PATH,
    load: () => import('@pixel-scientists/party/portal'),
  },
  grantsModule,
  formsModule,
  boardModule,
  volunteersModule,
  peopleModule,
  membershipModule,
  yourDataModule,
];

/** The session as the server returns it: the tools switched on for the funder are ids only, and left out until the server reports them. */
type FrontDoorSession = SessionData & { readonly modules?: readonly string[] };

/**
 * Whether the person sees a section: the tool is switched on for the funder
 * (party always is; a missing list means off, ADR 0024) and they hold one of
 * its portal permissions, or the one the section names. This only decides what to show; the server refuses
 * the rest.
 */
export function isVisible(session: FrontDoorSession, { id, permission }: PortalModule): boolean {
  const on = id === 'party' || (session.modules ?? []).includes(id);
  if (permission !== undefined) return on && hasPermission(session, permission);
  return (
    on &&
    Object.entries(permissions).some(
      ([name, { app }]) =>
        app === 'portal' && name.startsWith(`${id}.`) && hasPermission(session, name),
    )
  );
}

/** The sections this session may see: none without a session. */
export function visibleSections(session: FrontDoorSession | null): readonly PortalModule[] {
  return session === null ? [] : portalModules.filter((entry) => isVisible(session, entry));
}
