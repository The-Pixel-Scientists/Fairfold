// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way to report spending against a grant's budget, shown only once the
// award is released and has a budget. A page that cannot read it shows
// nothing.

import { getApplicantSpend } from '@pixel-scientists/grants/contracts';
import { Link, buttonClassName } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { spendPath } from '../paths.ts';

export function SpendLink({ applicationId }: { applicationId: string }) {
  const read = useCallback(async () => {
    try {
      const { lines } = await callApi(getApplicantSpend, { params: { applicationId } });
      return lines.length > 0;
    } catch {
      return false;
    }
  }, [applicationId]);
  const { read: shown } = useRead(read);
  if (shown.status !== 'ready' || !shown.data) return null;
  return (
    <Link
      to={spendPath(applicationId)}
      className={buttonClassName('secondary', 'w-full sm:w-auto')}
    >
      Your spending
    </Link>
  );
}
