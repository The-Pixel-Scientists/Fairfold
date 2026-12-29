// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One policy in force, to read and then say so. Saying so names the version
// on the page, so nobody confirms one they never saw.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Notice,
  PageHeader,
  Panel,
  useLoad,
  useSubmit,
  WhenLoaded,
  useTenantDay,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { confirmPolicyRead, readPolicy } from '../../contracts/index.ts';
import type { PolicyToRead } from '../../contracts/index.ts';
import { Gate, useParam } from '../Page.tsx';
import { GOVERNANCE_PATH, LIBRARY_PATH } from '../paths.ts';
import { formatDay } from '../words.ts';
import { policyFileHref } from './files.ts';
import { sizeText } from './words.ts';

const load = (policyId: string) => call(readPolicy, { params: { policyId } });

function Reading({ initial }: { initial: PolicyToRead }) {
  const tenantDay = useTenantDay();
  const [policy, setPolicy] = useState(initial);
  const form = useSubmit([], async () => {
    setPolicy(
      await call(confirmPolicyRead, {
        params: { policyId: policy.id },
        body: { versionId: policy.versionId },
      }),
    );
  });
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Policies to read', to: LIBRARY_PATH },
          { label: policy.title },
        ]}
        title={policy.title}
        eyebrow={`${policy.category}. Version ${String(policy.number)}, in force from ${formatDay(policy.effectiveOn)}`}
        {...(policy.summary === '' ? {} : { description: policy.summary })}
      />
      {policy.changeNote !== '' && (
        <Notice tone="info" title="What changed in this version">
          <span className="whitespace-pre-line">{policy.changeNote}</span>
        </Notice>
      )}
      {policy.file !== null && (
        <p className="text-body">
          <a
            href={policyFileHref(policy.id)}
            download
            className="font-medium text-ink underline underline-offset-4"
          >
            Download {policy.file.name}
          </a>{' '}
          <span className="text-muted">({sizeText(policy.file.bytes)})</span>
        </p>
      )}
      {policy.body !== '' && (
        <Panel title="What it says">
          <div className="max-w-prose text-body leading-relaxed whitespace-pre-line text-ink">
            {policy.body}
          </div>
        </Panel>
      )}
      <div role="status">
        {policy.readAt !== null && (
          <Notice tone="success" title={`You read this on ${formatDay(tenantDay(policy.readAt))}`}>
            You will be asked again when a new version comes into force.
          </Notice>
        )}
      </div>
      {policy.readAt === null && (
        <form noValidate onSubmit={form.onSubmit} className="flex flex-col items-start gap-2">
          {!policy.asked && (
            <p className="text-body text-muted">
              You are not asked to read this one, but you can still say that you have.
            </p>
          )}
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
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

function Loaded({ policyId }: { policyId: string }) {
  const { state, retry } = useLoad(load, policyId);
  return (
    <WhenLoaded state={state} label="Loading the policy" retry={retry}>
      {(policy) => <Reading key={policy.versionId} initial={policy} />}
    </WhenLoaded>
  );
}

export default function ReadPolicyPage() {
  return (
    <Gate permission="governance.policies.read" title="Policy">
      <Loaded policyId={useParam('policyId')} />
    </Gate>
  );
}
