// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The profiles asked of one organisation, for its page in CRM, or asked for
// one application, for the application's own page.

import { Link, Panel, Tag, useCan, useLoad, WhenLoaded } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import type { ProfileRequestSummary } from '../contracts/index.ts';
import { loadRequestsAbout } from './loaders.ts';
import { LinkButton } from './Page.tsx';
import { askPath, receivedPath, requestPath } from './paths.ts';
import { formatDay, MAY_BE_OTHER, requestStatusWords } from './words.ts';

function Row({ request }: { request: ProfileRequestSummary }) {
  const { label, tone } = requestStatusWords[request.status];
  return (
    <li className="flex flex-col items-start gap-1 text-body">
      <Link to={requestPath(request.id)} className="break-words">
        {request.purpose}
      </Link>
      <span className="flex flex-wrap items-center gap-2 text-muted">
        <Tag tone={tone}>{label}</Tag>
        {request.mayBeOther && <Tag tone="warning">{MAY_BE_OTHER}</Tag>}
        Asked {formatDay(request.madeAt)}
      </span>
      {request.receivedId !== null && (
        <Link to={receivedPath(request.receivedId)}>
          Read what they sent <span className="sr-only">for {request.purpose}</span>
        </Link>
      )}
    </li>
  );
}

export function ProfileRequestsPanel({
  organisationId,
  organisationName,
  applicationId,
}: {
  organisationId: string;
  organisationName: string;
  applicationId?: string;
}) {
  const ask = useCan('passport.requests.manage');
  const load = useCallback(
    () =>
      loadRequestsAbout(
        applicationId === undefined
          ? { organisation: organisationId }
          : { application: applicationId },
      ),
    [organisationId, applicationId],
  );
  const { state, retry } = useLoad(load);
  return (
    <Panel
      title="Organisation profile"
      actions={
        ask && (
          <LinkButton to={askPath(organisationId, organisationName, applicationId)}>
            Ask for their profile
          </LinkButton>
        )
      }
    >
      <WhenLoaded state={state} label="Loading profiles asked for" retry={retry}>
        {({ requests }) =>
          requests.length === 0 ? (
            <p className="text-body text-muted">Nobody has asked for it yet.</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {requests.map((request) => (
                <Row key={request.id} request={request} />
              ))}
            </ul>
          )
        }
      </WhenLoaded>
    </Panel>
  );
}
