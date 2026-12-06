// SPDX-License-Identifier: AGPL-3.0-or-later

import { roles } from '@pixel-scientists/domain/platform';
import type { Role } from '@pixel-scientists/domain/platform';
import { useWording } from '@pixel-scientists/ui';
import type { CheckboxOption } from '@pixel-scientists/ui';
import { useCallback, useMemo } from 'react';

/** What each console role lets a person do, in a sentence. The permissions behind them stay in the domain package. */
const can: Partial<Record<Role, string>> = {
  tenant_admin: 'Manages the team and settings, exports data and reads the audit log.',
  programme_manager:
    'Sets up programmes and rounds, assigns reviewers, records decisions and releases them.',
  reviewer:
    'Scores the applications assigned to them. Reviews are blind, so they never see applicant names.',
  due_diligence_officer:
    'Looks organisations up on the registers, runs sanctions screening and completes due diligence checklists and visits.',
  data_protection_lead:
    'Discloses equality monitoring answers when a person asks for their own data. Takes no part in assessing or deciding.',
  analyst: 'Builds and reads reports and prepares figures for publication.',
  payments_preparer:
    "Enters changes to payees' bank details and makes payment runs. Cannot approve their own.",
  payments_approver:
    'Approves changes to bank details and payment runs, and can see full bank details to check them.',
  payments_releaser: "Downloads an approved run's payment file for the bank and records it paid.",
};

/** The roles a team member can hold, in the order the domain package lists them. */
export const consoleRoles = (Object.keys(roles) as Role[]).filter(
  (role) => roles[role].app === 'console',
);

export const roleDescription = (role: Role): string => can[role] ?? '';

/** The funder's own name for each role, or the shipped one (the Wording settings). */
export function useRoleLabel(): (role: Role) => string {
  const word = useWording();
  return useCallback((role: Role) => word(`role.${role}`), [word]);
}

/** Checkboxes for choosing roles, each with the funder's name for it and what it allows. */
export function useRoleChoices(): readonly CheckboxOption[] {
  const roleLabel = useRoleLabel();
  return useMemo(
    () =>
      consoleRoles.map((role) => ({
        value: role,
        label: (
          <>
            {roleLabel(role)}
            <span className="block text-sm text-muted">{roleDescription(role)}</span>
          </>
        ),
      })),
    [roleLabel],
  );
}
