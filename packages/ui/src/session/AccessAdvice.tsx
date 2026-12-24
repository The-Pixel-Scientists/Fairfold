// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from 'react';

import { Link } from '../router/Link.tsx';
import { useCan } from './SessionProvider.tsx';

export interface AccessAdviceProps {
  /** What to tell someone who cannot give out roles. Defaults to asking an administrator for access. */
  children?: ReactNode;
}

/**
 * What a member who may not open a page can do about it. Most are told to
 * ask an administrator. A member who gives out roles is the administrator
 * the others are sent to, so they are pointed at the Team page, where they
 * can add a role to themselves or to whoever should do the work.
 */
export function AccessAdvice({ children }: AccessAdviceProps) {
  if (useCan('platform.members.manage')) {
    return (
      <p>
        None of your roles lets you. Add a role that does to yourself, or to whoever should do this,
        on the <Link to="/team">Team</Link> page.
      </p>
    );
  }
  return <p>{children ?? 'Ask an administrator at your organisation to give you access.'}</p>;
}
