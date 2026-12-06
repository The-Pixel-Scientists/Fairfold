// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programmes a target or a result may be for, read through grants.

import type { ProgrammeChoiceList } from '../contracts/index.ts';
import type { Args, ImpactDependencies } from './context.ts';

export function programmeHandlers(deps: ImpactDependencies) {
  async function listProgrammeChoices({ tx }: Args<unknown>): Promise<ProgrammeChoiceList> {
    return { programmes: await deps.programmeTitles(tx) };
  }

  return { listProgrammeChoices };
}
