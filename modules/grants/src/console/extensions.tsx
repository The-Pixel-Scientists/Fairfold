// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools add to a grant's page (#275) and an application's (#364). Grants knows nothing of
// Impact: the console app, which may import every tool, hands it panels to
// show in the grant's wide column, after its progress reports. Each panel
// reads its own data and shows nothing when it has none. It hands over the
// indicators a progress report form can ask for in the same way (#397).

import type { AskableIndicator } from '@pixel-scientists/domain/forms';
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

/** An application, and the organisation that made it, or null for a person's own. */
export interface SubmissionPartProps {
  submissionId: string;
  organisation: { readonly id: string; readonly name: string } | null;
}

export interface SubmissionExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<SubmissionPartProps>;
}

const Extensions = createContext<readonly GrantExtension[]>([]);

/** Gives the grant's page the panels other tools add. */
export const GrantExtensions = Extensions.Provider;

/** Reads the indicators a progress report form can ask for; an empty list while none can be. */
export type LoadIndicators = () => Promise<readonly AskableIndicator[]>;

const none: LoadIndicators = () => Promise.resolve([]);

const Indicators = createContext<LoadIndicators>(none);

/** Gives the report form's page the funder's indicators. */
export const ReportIndicators = Indicators.Provider;

export const useReportIndicators = (): LoadIndicators => useContext(Indicators);

export const useGrantExtensions = (): readonly GrantExtension[] => useContext(Extensions);

const OnSubmissions = createContext<readonly SubmissionExtension[]>([]);

/** Gives an application's page the panels other tools add. */
export const SubmissionExtensions = OnSubmissions.Provider;

export const useSubmissionExtensions = (): readonly SubmissionExtension[] =>
  useContext(OnSubmissions);
