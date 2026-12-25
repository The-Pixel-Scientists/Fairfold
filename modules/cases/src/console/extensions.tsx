// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools add to the figures page. Case Management knows nothing
// of what Impact does with a number: the console app, which may import every
// tool, hands the page its panels. Each reads its own data.

import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';

export interface FiguresPartProps {
  /** The service the page is showing; none while it shows every service. */
  serviceId: string | undefined;
}

export interface FiguresExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<FiguresPartProps>;
}

const Extensions = createContext<readonly FiguresExtension[]>([]);

/** Gives the figures page the panels other tools add. */
export const FiguresExtensions = Extensions.Provider;

export const useFiguresExtensions = (): readonly FiguresExtension[] => useContext(Extensions);
