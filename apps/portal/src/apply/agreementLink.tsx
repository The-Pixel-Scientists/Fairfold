// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way to the agreement a funder offers with an award, shown only once
// it is offered, marked while it waits to be accepted. A page that cannot
// read it shows nothing.

import { getApplicantAgreement } from '@pixel-scientists/grants/contracts';
import { Link, Tag, buttonClassName } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { agreementPath } from '../paths.ts';

export function AgreementLink({ applicationId }: { applicationId: string }) {
  const read = useCallback(async () => {
    try {
      const { agreement } = await callApi(getApplicantAgreement, { params: { applicationId } });
      return agreement?.state ?? null;
    } catch {
      return null;
    }
  }, [applicationId]);
  const { read: state } = useRead(read);
  if (state.status !== 'ready' || state.data === null) return null;
  const waiting = state.data === 'offered';
  return (
    <Link
      to={agreementPath(applicationId)}
      aria-label={waiting ? 'Grant agreement, to accept' : 'Grant agreement'}
      className={buttonClassName(waiting ? 'primary' : 'secondary', 'w-full sm:w-auto')}
    >
      Grant agreement{' '}
      {waiting && (
        <span className="ml-2">
          <Tag tone="warning">to accept</Tag>
        </span>
      )}
    </Link>
  );
}
