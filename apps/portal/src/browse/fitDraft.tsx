// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a visitor has said on `/which-grant`. It is held in memory above the
// pages, so reading about a grant and coming back loses nothing. It is never
// saved on the device, and goes when the page is closed or reloaded, or when
// someone signs out.

import type { RoundApplicants } from '@pixel-scientists/grants/contracts';
import { useSession } from '@pixel-scientists/ui';
import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';

/** What has been typed or chosen, as the boxes hold it. */
export interface FitDraft {
  readonly applicant: RoundApplicants | '';
  readonly amount: unknown;
  readonly postcode: string;
  readonly questions: ReadonlyMap<string, number>;
}

export const EMPTY: FitDraft = { applicant: '', amount: null, postcode: '', questions: new Map() };

const FitDraftContext = createContext<readonly [FitDraft, (draft: FitDraft) => void] | null>(null);

export function FitDraftProvider({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const [draft, setDraft] = useState(EMPTY);
  const [status, setStatus] = useState(state.status);
  if (status !== state.status) {
    setStatus(state.status);
    if (status === 'ready') setDraft(EMPTY);
  }
  return <FitDraftContext value={[draft, setDraft]}>{children}</FitDraftContext>;
}

export function useFitDraft() {
  const held = useContext(FitDraftContext);
  if (held === null) throw new Error('useFitDraft must be used inside a FitDraftProvider.');
  return held;
}
