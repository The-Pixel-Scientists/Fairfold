// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools add to a grant's page (#275) and an application's (#364). Grants knows nothing of
// Impact: the console app, which may import every tool, hands it panels to
// show in the grant's wide column, after its progress reports. Each panel
// reads its own data and shows nothing when it has none.

import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';

export interface GrantPartProps {
  /** The submission the grant was awarded on. */
  submissionId: string;
}

export interface GrantExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<GrantPartProps>;
}

/** An application, and the organisation that made it. */
export interface SubmissionPartProps {
  submissionId: string;
  organisationId: string;
  organisationName: string;
}

export interface SubmissionExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<SubmissionPartProps>;
}

const Extensions = createContext<readonly GrantExtension[]>([]);

/** Gives the grant's page the panels other tools add. */
export const GrantExtensions = Extensions.Provider;

export const useGrantExtensions = (): readonly GrantExtension[] => useContext(Extensions);

const OnSubmissions = createContext<readonly SubmissionExtension[]>([]);

/** Gives an application's page the panels other tools add. */
export const SubmissionExtensions = OnSubmissions.Provider;

export const useSubmissionExtensions = (): readonly SubmissionExtension[] =>
  useContext(OnSubmissions);
