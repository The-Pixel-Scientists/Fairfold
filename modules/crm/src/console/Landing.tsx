// SPDX-License-Identifier: AGPL-3.0-or-later

import { LoadingState, useCan, useNavigate } from '@pixel-scientists/ui';
import { lazy, Suspense, useEffect, useRef } from 'react';

import { EMAIL_LOGGING_PATH } from './emails/api.ts';
import { Needs } from './Needs.tsx';

const Search = lazy(() => import('./SearchPage.tsx'));

/**
 * The section's landing page. Its code loads when the page first shows. A
 * member who may not read records but looks after email logging (a funder
 * administrator, by default) follows the section's link here, so they go on
 * to email logging rather than to a page that is not there.
 */
export default function Landing() {
  const records = useCan('crm.records.read');
  const logging = useCan('crm.mail_log.manage');
  if (!records && logging) return <GoOn to={EMAIL_LOGGING_PATH} />;
  return (
    <Needs permission="crm.records.read">
      <Suspense fallback={<LoadingState label="Loading records" />}>
        <Search />
      </Suspense>
    </Needs>
  );
}

function GoOn({ to }: { to: string }) {
  const navigate = useNavigate();
  const went = useRef(false);
  useEffect(() => {
    if (went.current) return;
    went.current = true;
    setTimeout(() => {
      navigate(to, { replace: true });
    }, 0);
  }, [navigate, to]);
  return <LoadingState label="Opening email logging" />;
}
