// SPDX-License-Identifier: AGPL-3.0-or-later
//
// atlas's audit action codes (architecture rule 4). Events hold ids, codes
// and counts, and name the fields that changed: never what a note or a gap
// says. Looking at open data is not recorded, as anybody can.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const atlasAuditActions = defineAuditActions('atlas', [
  'atlas.setting.changed',
  'atlas.theme.added',
  'atlas.theme.changed',
  'atlas.gap_stage.added',
  'atlas.gap_stage.changed',
  'atlas.place_choice.made',
  'atlas.place_choice.removed',
  'atlas.recipient_match.made',
  'atlas.recipient_match.removed',
  'atlas.gap.noted',
  'atlas.gap.changed',
  'atlas.gap.note_added',
  'atlas.saved_view.added',
  'atlas.saved_view.removed',
]);

export type AtlasAuditAction = (typeof atlasAuditActions)[number];
