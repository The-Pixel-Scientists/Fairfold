// SPDX-License-Identifier: AGPL-3.0-or-later

import { offeredConsoleRoles, roles } from '@pixel-scientists/domain/platform';
import type { Role } from '@pixel-scientists/domain/platform';
import { useWording } from '@pixel-scientists/ui';
import type { CheckboxOption } from '@pixel-scientists/ui';
import { createContext, useCallback, useContext, useMemo } from 'react';

/** What each console role lets a person do, in a sentence. The permissions behind them stay in the domain package. */
const can: Partial<Record<Role, string>> = {
  tenant_admin: 'Manages the team and settings, exports data and reads the audit log.',
  programme_manager:
    'Sets up programmes and rounds, assigns reviewers, exports applications, records decisions and releases them.',
  reviewer:
    'Scores the applications assigned to them. Reviews are blind, so they never see applicant names.',
  due_diligence_officer:
    'Looks organisations up on the registers, runs sanctions screening and completes due diligence checklists and visits.',
  data_protection_lead:
    'Answers requests about personal data, including exports, erasures and equality monitoring answers, and handles breaches. Takes no part in assessing or deciding.',
  analyst: 'Builds and reads reports and prepares figures for publication.',
  payments_preparer:
    "Enters changes to payees' bank details and makes payment runs. Cannot approve their own.",
  payments_approver:
    'Approves changes to bank details and payment runs, and can see full bank details to check them.',
  case_worker:
    'Works on the cases they are named on: notes, plans, assessments and appointments. Sees no other case.',
  case_manager:
    'Decides referrals, names who works on each case, and reads caseloads and waiting lists for the services they manage.',
  safeguarding_lead:
    'Is told about serious concerns, restricts cases, and uses and reviews emergency access.',
  payments_releaser: "Downloads an approved run's payment file for the bank and records it paid.",
  funds_manager:
    'Keeps the funds and their budgets, says what each payment is charged to, and asks to move money between budgets.',
  funds_approver: 'Approves moves of money between budgets that someone else asked for.',
  volunteer_coordinator:
    'Runs volunteer roles, shifts and hours, keeps volunteers’ records, and checks and approves their expenses.',
  recruiter:
    'Opens vacancies, runs shortlisting and interviews, and keeps candidates’ records. Cannot approve recruiting for a post.',
  membership_manager:
    'Decides membership applications, keeps members’ records, renewals and subscriptions, and runs events for members.',
  bid_manager:
    'Finds funders, writes the bids you make to them and asks for each to be signed off.',
  bid_signatory: 'Reads the bids you make to funders and signs them off. Does not write them.',
  activities_manager:
    'Runs projects, their contracts, suppliers and orders, and asks for purchases to be approved.',
  purchasing_approver: 'Approves purchases that someone else asked for.',
  fundraiser:
    'Keeps supporters, gifts, campaigns and appeals, thanks donors, and keeps contacts in the CRM.',
  gift_aid_claimer: 'Records gifts and declarations, and makes the Gift Aid claims.',
};

/** The shipped roles a team member can hold, in the order the domain package lists them. */
export const consoleRoles = offeredConsoleRoles;

/** A role the funder made itself (issue 90), as the team answer names it. */
export interface OwnRole {
  readonly key: string;
  readonly name: string;
  readonly description: string;
}

const OwnRoles = createContext<readonly OwnRole[]>([]);

/** Gives the team screens the funder's own roles, from the team answer. */
export const OwnRolesProvider = OwnRoles.Provider;

export const useOwnRoles = (): readonly OwnRole[] => useContext(OwnRoles);

const isShipped = (role: string): role is Role => Object.hasOwn(roles, role);

export const roleDescription = (role: string, own: readonly OwnRole[] = []): string =>
  own.find(({ key }) => key === role)?.description ?? (isShipped(role) ? (can[role] ?? '') : '');

/**
 * The funder's own name for each role, or the shipped one (the Wording
 * settings). `given` names the funder's own roles where no provider does.
 */
export function useRoleLabel(given?: readonly OwnRole[]): (role: string) => string {
  const word = useWording();
  const provided = useOwnRoles();
  const own = given ?? provided;
  return useCallback(
    (role: string) =>
      own.find(({ key }) => key === role)?.name ??
      (isShipped(role) ? word(`role.${role}`) : 'A role that was removed'),
    [word, own],
  );
}

/** Checkboxes for choosing roles, each with the funder's name for it and what it allows. */
export function useRoleChoices(): readonly CheckboxOption[] {
  const roleLabel = useRoleLabel();
  const own = useOwnRoles();
  return useMemo(
    () =>
      [...consoleRoles, ...own.map(({ key }) => key)].map((role) => ({
        value: role,
        label: (
          <>
            {roleLabel(role)}
            <span className="block text-sm text-muted">{roleDescription(role, own)}</span>
          </>
        ),
      })),
    [roleLabel, own],
  );
}
