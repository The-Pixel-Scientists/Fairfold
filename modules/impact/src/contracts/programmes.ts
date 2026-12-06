// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programmes a target or a result may be for. They are grants' records:
// impact keeps a programme's id alone, and the server reads the titles
// through grants (ADR 0016). Anyone who may read outcomes may read the
// list, so a target or result can say which programme it is for by name. A
// funder with no programmes gets an empty list, and every target and result
// is then for the funder as a whole.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

/** By title. */
export const programmeChoiceListSchema = z.object({
  programmes: z.array(z.object({ id: idSchema, title: z.string() })),
});

export type ProgrammeChoiceList = z.infer<typeof programmeChoiceListSchema>;
