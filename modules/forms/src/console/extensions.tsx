// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools add to a form's pages. Forms knows nothing of Impact: the
// console app, which may import every tool, hands it the indicators a
// question can ask for, and panels to show with a form's responses. Each
// panel reads its own data and shows nothing when it has none.

import type { AskableIndicator } from '@pixel-scientists/domain/forms';
import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';

export interface ResponsesPartProps {
  formId: string;
}

export interface ResponsesExtension {
  /** Unique among the extensions, for React. */
  key: string;
  Panels: ComponentType<ResponsesPartProps>;
}

const Extensions = createContext<readonly ResponsesExtension[]>([]);

/** Gives a form's responses page the panels other tools add. */
export const ResponsesExtensions = Extensions.Provider;

export const useResponsesExtensions = (): readonly ResponsesExtension[] => useContext(Extensions);

/** Reads the indicators a question can ask for; an empty list while none can be. */
export type LoadFormIndicators = () => Promise<readonly AskableIndicator[]>;

const none: LoadFormIndicators = () => Promise.resolve([]);

const Indicators = createContext<LoadFormIndicators>(none);

/** Gives the form builder the organisation's indicators. */
export const FormIndicators = Indicators.Provider;

export const useFormIndicators = (): LoadFormIndicators => useContext(Indicators);
