// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useParam } from '@pixel-scientists/ui/tool';

import { loadRoleForm } from './loaders.ts';
import { Gate } from './Page.tsx';
import { rolePath, VOLUNTEER_ROLES_PATH, VOLUNTEERS_PATH } from './paths.ts';
import { RoleForm } from './RoleForm.tsx';

function Body() {
  const { state, retry } = useLoad(loadRoleForm, useParam('roleId'));
  return (
    <WhenLoaded state={state} label="Loading the role" retry={retry}>
      {({ role, choices }) => (
        <>
          <PageHeader
            title={`Change ${role.title}`}
            breadcrumbs={[
              { label: 'Volunteers', to: VOLUNTEERS_PATH },
              { label: 'Roles', to: VOLUNTEER_ROLES_PATH },
              { label: role.title, to: rolePath(role.id) },
              { label: 'Change' },
            ]}
          />
          <RoleForm role={role} choices={choices} />
        </>
      )}
    </WhenLoaded>
  );
}

export default function EditRolePage() {
  return (
    <Gate permission="volunteers.roles.manage" title="Change a role">
      <Body />
    </Gate>
  );
}
