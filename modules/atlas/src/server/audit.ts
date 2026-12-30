// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027): nobody. The map
// is of places, causes and funders, and individuals' grants are never kept.
// See the party module's audit.ts for the rules the platform applies.

import type { AtlasAuditAction } from '../contracts/index.ts';
import type { Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const setup: SubjectRule = { none: 'How the workspace looks at the map, not a person.' };
const recipient: SubjectRule = { none: 'An organisation in open data, never a person.' };
const gap: SubjectRule = { none: 'A place or a cause that few fund, not a person.' };

export const atlasSubjectRules: Readonly<Record<AtlasAuditAction, SubjectRule>> = {
  'atlas.setting.changed': setup,
  'atlas.theme.added': setup,
  'atlas.theme.changed': setup,
  'atlas.gap_stage.added': setup,
  'atlas.gap_stage.changed': setup,
  'atlas.place_choice.made': setup,
  'atlas.place_choice.removed': setup,
  'atlas.recipient_match.made': recipient,
  'atlas.recipient_match.removed': recipient,
  'atlas.gap.noted': gap,
  'atlas.gap.changed': gap,
  'atlas.gap.note_added': gap,
  'atlas.saved_view.added': setup,
  'atlas.saved_view.removed': setup,
};
