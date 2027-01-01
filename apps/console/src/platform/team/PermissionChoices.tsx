// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The permissions of a role, grouped by tool (#1191). Each group starts with
// those that open the tool. A ticked permission that needs another the role
// lacks says so under it (#1190); nothing is ticked for the person and the
// role saves either way, because somebody may hold the other through a
// second role. Tools that are switched off come last, folded away.

import {
  allNeedsOf,
  formatNumber,
  LANGUAGE,
  moduleOn,
  modules,
  permissions as catalogue,
  permissionsByTool,
} from '@pixel-scientists/domain/platform';
import type { ModuleId, Permission } from '@pixel-scientists/domain/platform';
import { CheckboxGroup, Disclosure, FieldGroup, useSession } from '@pixel-scientists/ui';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import type { NavigationSession } from '../../shell/navigation.ts';

const inCatalogue = (permission: string): permission is Permission =>
  Object.hasOwn(catalogue, permission);

export const permissionLabel = (permission: string): string =>
  inCatalogue(permission) ? catalogue[permission].label : 'A permission that was removed';

const names = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

/** What a ticked permission still needs, or null where the role has it all. */
function missing(permission: Permission, chosen: readonly string[]): string | null {
  const needs = allNeedsOf(permission).filter((need) => !chosen.includes(need));
  return needs.length === 0
    ? null
    : `To be of use, this also needs ${names.format(needs.map((need) => `“${permissionLabel(need)}”`))}.`;
}

const groupName = (module: ModuleId) =>
  module === 'platform' ? 'Across all tools' : modules[module].label;

interface PermissionChoicesProps {
  /** Every permission a role may have, in catalogue order. */
  grantable: readonly string[];
  chosen: readonly string[];
  onChosenChange: (chosen: string[]) => void;
  error?: ReactNode;
}

export function PermissionChoices({
  grantable,
  chosen,
  onChosenChange,
  error,
}: PermissionChoicesProps) {
  const { state } = useSession();
  const on = state.status === 'ready' ? (state.session as NavigationSession).modules : undefined;
  const [said, setSaid] = useState('');
  const groups = useMemo(() => permissionsByTool(grantable.filter(inCatalogue)), [grantable]);
  const isOn = ({ module }: { module: ModuleId }) =>
    moduleOn(
      module,
      on?.some((id) => id === module),
    );
  const shown = groups.filter(isOn);
  const off = groups.filter((group) => !isOn(group));
  const tickedOff = off
    .flatMap((group) => group.permissions)
    .filter((id) => chosen.includes(id)).length;

  function change(own: readonly Permission[], ticked: readonly string[]) {
    const next = grantable.filter((id) =>
      own.some((each) => each === id) ? ticked.includes(id) : chosen.includes(id),
    );
    const added = own.find((id) => ticked.includes(id) && !chosen.includes(id));
    const needs = added === undefined ? null : missing(added, next);
    setSaid(added === undefined || needs === null ? '' : `${permissionLabel(added)}. ${needs}`);
    onChosenChange(next);
  }

  const group = ({ module, permissions }: (typeof groups)[number], id?: string) => (
    <CheckboxGroup
      key={module}
      {...(id !== undefined && { id })}
      legend={<h3 className="text-lg font-semibold tracking-tight">{groupName(module)}</h3>}
      name="permissions"
      values={chosen}
      onValuesChange={(ticked) => {
        change(permissions, ticked);
      }}
      options={permissions.map((permission) => {
        const note = chosen.includes(permission) ? missing(permission, chosen) : null;
        return {
          value: permission,
          label: permissionLabel(permission),
          ...(note !== null && { note }),
        };
      })}
    />
  );

  return (
    <FieldGroup
      legend="Permissions"
      hint="Choose at least one. In each tool, those that open it come first. Some need others to be of use, and say so once you tick them. A person can have the others from another role."
      error={error}
    >
      <div className="flex min-w-0 flex-col gap-6">
        {/* The problem's link goes to the first box, so the first group takes its id. */}
        {shown.map((each, index) => group(each, index === 0 ? 'permissions' : undefined))}
        {off.length > 0 && (
          <Disclosure
            label={`Tools that are switched off (${formatNumber(off.length)})${tickedOff === 0 ? '' : `, ${formatNumber(tickedOff)} ticked`}`}
          >
            <div className="flex min-w-0 flex-col gap-6">
              <p className="text-body text-muted">
                These do nothing until you switch the tool on in Settings, under Modules.
              </p>
              {off.map((each) => group(each))}
            </div>
          </Disclosure>
        )}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </FieldGroup>
  );
}
