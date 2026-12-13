// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way to report figures against a grant's indicators, shown only once
// the award is released and the funder has set figures for its programme.
// A page that cannot read them, as when the funder does not use outcomes,
// shows nothing.

import { getApplicantFigures } from '@pixel-scientists/impact/contracts';
import { Link, buttonClassName } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { figuresPath } from '../paths.ts';

export function FiguresLink({ applicationId }: { applicationId: string }) {
  const read = useCallback(async () => {
    try {
      const { indicators, figures } = await callApi(getApplicantFigures, {
        params: { applicationId },
      });
      return indicators.length > 0 || figures.length > 0;
    } catch {
      return false;
    }
  }, [applicationId]);
  const { read: shown } = useRead(read);
  if (shown.status !== 'ready' || !shown.data) return null;
  return (
    <Link
      to={figuresPath(applicationId)}
      className={buttonClassName('secondary', 'w-full sm:w-auto')}
    >
      Your figures
    </Link>
  );
}
