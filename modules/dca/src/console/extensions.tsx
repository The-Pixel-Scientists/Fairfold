// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools add to a project's page. Activities knows nothing of
// Fund Accounting's or Impact's screens: the console app, which may import
// every tool, hands it panels to show. Each panel reads its own data and
// shows nothing when it has none.

import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';

export interface ProjectPartProps {
  projectId: string;
}

export interface ProjectExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<ProjectPartProps>;
}

const Extensions = createContext<readonly ProjectExtension[]>([]);

/** Gives the project's page the panels other tools add. */
export const ProjectExtensions = Extensions.Provider;

export const useProjectExtensions = (): readonly ProjectExtension[] => useContext(Extensions);
