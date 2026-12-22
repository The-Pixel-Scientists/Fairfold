// SPDX-License-Identifier: AGPL-3.0-or-later

import { PageHeader, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadRoleChoices } from './loaders.ts';
import { Gate } from './Page.tsx';
import { VOLUNTEER_ROLES_PATH, VOLUNTEERS_PATH } from './paths.ts';
import { RoleForm } from './RoleForm.tsx';

function Body() {
  const { state, retry } = useLoad(loadRoleChoices);
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) => <RoleForm choices={choices} />}
    </WhenLoaded>
  );
}

export default function NewRolePage() {
  return (
    <Gate permission="volunteers.roles.manage" title="Make a role">
      <PageHeader
        title="Make a role"
        description="It is saved as a draft that only staff see. Open it when it is ready."
        breadcrumbs={[
          { label: 'Volunteers', to: VOLUNTEERS_PATH },
          { label: 'Roles', to: VOLUNTEER_ROLES_PATH },
          { label: 'Make a role' },
        ]}
      />
      <Body />
    </Gate>
  );
}
