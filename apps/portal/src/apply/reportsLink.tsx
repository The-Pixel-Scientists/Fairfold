// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way to the progress reports a grant owes, shown only once the funder
// has asked for one, with how many are waiting to be sent. A page that cannot
// read them shows nothing.

import { listApplicantReports } from '@pixel-scientists/grants/contracts';
import { Link, Tag, buttonClassName } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { reportsPath } from '../paths.ts';

export function ReportsLink({ applicationId }: { applicationId: string }) {
  const read = useCallback(async () => {
    try {
      const { reports } = await callApi(listApplicantReports, { params: { applicationId } });
      return {
        total: reports.length,
        waiting: reports.filter(({ state }) => state === 'due' || state === 'returned').length,
      };
    } catch {
      return { total: 0, waiting: 0 };
    }
  }, [applicationId]);
  const { read: counted } = useRead(read);
  if (counted.status !== 'ready' || counted.data.total === 0) return null;
  const { waiting } = counted.data;
  const label = `Progress reports${waiting > 0 ? `, ${String(waiting)} to send` : ''}`;
  return (
    <Link
      to={reportsPath(applicationId)}
      aria-label={label}
      className={buttonClassName('secondary', 'w-full sm:w-auto')}
    >
      {/* The space keeps the words on the button the same as its name, for
          someone who speaks to their device; the gap is the margin's. */}
      Progress reports{' '}
      {waiting > 0 && (
        <span className="ml-2">
          <Tag tone="warning">{waiting} to send</Tag>
        </span>
      )}
    </Link>
  );
}
