// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '../router/Link.tsx';
import type { LinkProps } from '../router/Link.tsx';
import { useCan } from './SessionProvider.tsx';

export interface PermittedLinkProps extends LinkProps {
  /** The permission that opens the page the link goes to. */
  permission: string;
}

/**
 * A link for a member who may open the page it goes to. Anyone else gets the
 * same words as plain text, so a name in a list never leads to a refusal.
 * Use it where a page lists records from another tool, whose readers are not
 * always this page's readers.
 */
export function PermittedLink({ permission, children, ...link }: PermittedLinkProps) {
  if (!useCan(permission)) return <>{children}</>;
  return <Link {...link}>{children}</Link>;
}
