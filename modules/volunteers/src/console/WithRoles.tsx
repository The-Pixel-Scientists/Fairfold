// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form that adds someone to a role, once there is a role to add them to.

import { EmptyState, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { LinkButton } from '@pixel-scientists/ui/tool';
import type { ReactNode } from 'react';

import { loadChoices } from './loaders.ts';
import type { Choices } from './loaders.ts';
import { NEW_ROLE_PATH } from './paths.ts';

export function WithRoles({ children }: { children: (choices: Choices) => ReactNode }) {
  const { state, retry } = useLoad(loadChoices);
  const roles = useCan('volunteers.roles.manage');
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(choices) =>
        choices.roles.some(({ status }) => status !== 'closed') ? (
          children(choices)
        ) : (
          <EmptyState
            title="Make a role first"
            action={roles && <LinkButton to={NEW_ROLE_PATH}>Make a role</LinkButton>}
          >
            <p>Everyone here volunteers in a role, so there needs to be one to add them to.</p>
          </EmptyState>
        )
      }
    </WhenLoaded>
  );
}
