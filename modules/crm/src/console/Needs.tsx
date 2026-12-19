// SPDX-License-Identifier: AGPL-3.0-or-later

import { NotFoundPage, useCan } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { useCrmOn } from './Gate.tsx';
import { SectionNav } from './SectionNav.tsx';

/**
 * A page for members with one permission, while crm is on. Anyone else gets
 * the page for an address that is not there, and the page makes no request.
 * The page's own permission is the only one asked for: a member who looks
 * after email logging need not be able to read records.
 */
export function Needs({ permission, children }: { permission: string; children: ReactNode }) {
  const can = useCan(permission);
  const on = useCrmOn();
  if (!can || !on) return <NotFoundPage />;
  return (
    <div className="flex flex-col gap-stack">
      <SectionNav />
      {children}
    </div>
  );
}
