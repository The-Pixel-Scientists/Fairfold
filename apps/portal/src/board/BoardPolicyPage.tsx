// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One policy for a trustee to read, then to say that they have. Saying so
// names the version on the page.

import { apiBasePath } from '@pixel-scientists/domain/api';
import {
  confirmTrusteePolicyRead,
  downloadTrusteePolicy,
  readTrusteePolicy,
} from '@pixel-scientists/governance/contracts';
import type { PolicyToRead } from '@pixel-scientists/governance/contracts';
import {
  Button,
  Notice,
  useParams,
  useRecordTitle,
  useSubmit,
  useTenantDay,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { Block } from '../apply/parts.tsx';
import { standaloneLink } from '../links.ts';
import { ReadPage } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { boardCrumb, BoardScreen, dayOf, sizeOf } from './parts.tsx';
import { BOARD_POLICIES_PATH } from './paths.ts';

const fileHref = (policyId: string) =>
  `${apiBasePath}${downloadTrusteePolicy.path.replace(':policyId', encodeURIComponent(policyId))}`;

function Policy({ initial }: { initial: PolicyToRead }) {
  const tenantDay = useTenantDay();
  const [policy, setPolicy] = useState(initial);
  const form = useSubmit([], async () => {
    setPolicy(
      await callApi(confirmTrusteePolicyRead, {
        params: { policyId: policy.id },
        body: { versionId: policy.versionId },
      }),
    );
  });
  return (
    <>
      {policy.changeNote !== '' && (
        <Notice tone="info" title="What changed in this version">
          <span className="whitespace-pre-line">{policy.changeNote}</span>
        </Notice>
      )}
      {policy.file !== null && (
        <p className="text-body">
          <a href={fileHref(policy.id)} download className={standaloneLink}>
            Download {policy.file.name}
          </a>{' '}
          <span className="text-muted">({sizeOf(policy.file.bytes)})</span>
        </p>
      )}
      {policy.body !== '' && (
        <Block title="What it says">
          <div className="max-w-prose whitespace-pre-line text-body leading-relaxed text-ink">
            {policy.body}
          </div>
        </Block>
      )}
      <div role="status">
        {policy.readAt !== null && (
          <Notice tone="success" title={`You read this on ${dayOf(tenantDay(policy.readAt))}`}>
            We will ask again when a new version comes into force.
          </Notice>
        )}
      </div>
      {policy.readAt === null && (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col items-start gap-3">
          {!policy.asked && (
            <p className="text-body text-muted">
              You are not asked to read this one, but you can still say that you have.
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            className="w-full sm:w-auto"
            aria-disabled={form.pending || undefined}
          >
            I have read this policy
          </Button>
          {form.errors[0] !== undefined && (
            <p role="alert" className="text-body font-medium text-danger">
              {form.errors[0].message}
            </p>
          )}
        </form>
      )}
    </>
  );
}

function LoadedPolicy({ policyId }: { policyId: string }) {
  const read = useCallback(() => callApi(readTrusteePolicy, { params: { policyId } }), [policyId]);
  const { read: state, retry } = useRead(read);
  const policy = state.status === 'ready' ? state.data : null;
  const title = policy?.title ?? 'Policy';
  // Which policy, in the title of the browser tab.
  useRecordTitle(policy?.title);
  return (
    <ReadPage
      title={title}
      breadcrumbs={[boardCrumb, { label: 'Policies', to: BOARD_POLICIES_PATH }, { label: title }]}
      intro={
        policy !== null && (
          <p>
            Version {policy.number}, in force from {dayOf(policy.effectiveOn)}.
          </p>
        )
      }
      read={state}
      retry={retry}
      missing={{
        text: 'This policy is no longer in force.',
        to: BOARD_POLICIES_PATH,
        link: 'See the policies in force',
      }}
    >
      {(loaded) => <Policy initial={loaded} />}
    </ReadPage>
  );
}

export default function BoardPolicyPage() {
  const policyId = useParams()['policyId'] ?? '';
  return (
    <BoardScreen name={policyId}>
      <LoadedPolicy policyId={policyId} />
    </BoardScreen>
  );
}
