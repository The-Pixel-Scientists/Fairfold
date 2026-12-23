// SPDX-License-Identifier: AGPL-3.0-or-later
//
// On a grant's page in Grants: the help given to the grantee about it.

import { Link, Panel, useLoad } from '@pixel-scientists/ui';

import { loadGrantSupport } from './loaders.ts';
import { SUPPORT_PATH } from './paths.ts';
import { count, formatDate, timeWords } from './words.ts';

export function GrantSupportPanel({ submissionId }: { submissionId: string }) {
  const { state } = useLoad(loadGrantSupport, submissionId);
  if (state.status !== 'ready') return null;
  const { support, total, minutes } = state.value;
  return (
    <Panel
      title="Help given beside the grant"
      actions={
        <Link to={total === 0 ? SUPPORT_PATH : `${SUPPORT_PATH}?grant=${submissionId}`}>
          {total === 0 ? 'Record help given' : 'See all of it'}
        </Link>
      }
    >
      {total === 0 ? (
        <p className="text-body text-muted">None recorded for this grant.</p>
      ) : (
        <>
          <p className="text-body text-muted">
            {count(total, 'time')}
            {minutes === 0 ? '' : `, ${timeWords(minutes)} of staff time`}.
          </p>
          <ul className="flex flex-col gap-2 text-body text-ink">
            {support.slice(0, 3).map((row) => (
              <li key={row.id}>
                {row.kind.label}, {formatDate(row.givenOn)}
                <span className="block text-muted">{row.note}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
