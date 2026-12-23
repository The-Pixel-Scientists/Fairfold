// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools add to a CRM record (issue 177). CRM knows nothing of
// grants, payments or checks: the console app, which may import every tool,
// hands it parts to show on an organisation's page. A summary sits under the
// page's heading, with the record's headline figures; panels sit after its
// contacts and tasks. Each part reads its own data and shows nothing when it has none.

import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';

export interface RecordPartProps {
  organisationId: string;
  organisationName: string;
}

export interface OrganisationExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Summary?: ComponentType<RecordPartProps>;
  Panels?: ComponentType<RecordPartProps>;
}

const Extensions = createContext<readonly OrganisationExtension[]>([]);

/** Gives CRM's pages the parts other tools add. */
export const CrmExtensions = Extensions.Provider;

export const useOrganisationExtensions = (): readonly OrganisationExtension[] =>
  useContext(Extensions);

export interface PersonPartProps {
  personId: string;
}

/** What another tool adds to a person's page: panels after their lists. */
export interface PersonExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<PersonPartProps>;
}

const PersonExtensions = createContext<readonly PersonExtension[]>([]);

/** Gives CRM's person page the parts other tools add. */
export const CrmPersonExtensions = PersonExtensions.Provider;

export const usePersonExtensions = (): readonly PersonExtension[] => useContext(PersonExtensions);
