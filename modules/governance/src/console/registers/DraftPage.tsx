// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writing the next version of a policy: its words, or a file, or both. It
// starts from the version before, so a small change is a small change.

import { call, ProblemError, upload } from '@pixel-scientists/domain/api';
import { fileTypeExtensions, fileTypes } from '@pixel-scientists/domain/files';
import {
  Button,
  ErrorSummary,
  Input,
  PageHeader,
  WhenLoaded,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useId, useState } from 'react';

import { savePolicyDraft, uploadPolicyFile } from '../../contracts/index.ts';
import type { Policy, PolicyVersion } from '../../contracts/index.ts';
import { Gate, LinkButton, useParam } from '../Page.tsx';
import { GOVERNANCE_PATH, POLICIES_PATH, policyPath } from '../paths.ts';
import { naming, topField } from '../problems.ts';
import { loadPolicy } from './loaders.ts';
import { TextArea } from './parts.tsx';
import { sizeText } from './words.ts';

const accept = fileTypes.flatMap((type) => fileTypeExtensions[type]).join(',');

/** One file, sent and scanned as soon as it is chosen, and kept when the draft is saved. */
function FileField({
  file,
  onChange,
  onBusy,
}: {
  file: PolicyVersion['file'];
  onChange: (file: PolicyVersion['file']) => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  async function add(chosen: File) {
    setProblem('');
    setSending(true);
    onBusy(true);
    try {
      const { id: fileId, name, bytes } = await upload(uploadPolicyFile, {}, chosen);
      onChange({ id: fileId, name, bytes });
    } catch (error) {
      setProblem(
        error instanceof ProblemError
          ? error.detail
          : 'The file was not added. Check your connection and try again.',
      );
    } finally {
      setSending(false);
      onBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-body font-medium text-ink">
        File <span className="font-normal text-muted">(optional)</span>
      </label>
      <p id={`${id}-hint`} className="text-body text-muted" role="status">
        {sending
          ? 'Uploading and checking the file for viruses.'
          : 'Upload the policy as a PDF or a document, up to 10 MB, instead of writing it above or as well.'}
      </p>
      {file !== null && (
        <p className="flex flex-wrap items-center gap-2 text-body text-ink">
          <span>
            {file.name} <span className="text-muted">({sizeText(file.bytes)})</span>
          </span>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(null);
            }}
          >
            Remove <span className="sr-only">{file.name}</span>
          </Button>
        </p>
      )}
      <Input
        id={id}
        type="file"
        accept={accept}
        aria-describedby={`${id}-hint`}
        disabled={sending}
        onChange={(event) => {
          const chosen = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (chosen !== undefined) void add(chosen);
        }}
      />
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
    </div>
  );
}

function Draft({ policy }: { policy: Policy }) {
  const navigate = useNavigate();
  const draft = policy.versions.find((version) => version.approvedOn === null);
  const before = draft ?? policy.versions[0];
  const [body, setBody] = useState(before?.body ?? '');
  const [file, setFile] = useState(before?.file ?? null);
  const [changeNote, setChangeNote] = useState(draft?.changeNote ?? '');
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState(false);
  useLeaveGuard(touched && !saved);
  // Once the guard has been taken down, so saving never asks about leaving.
  useEffect(() => {
    if (saved) navigate(policyPath(policy.id));
  }, [saved, navigate, policy.id]);
  const first = policy.versions.every((version) => version.approvedOn === null);
  const number =
    draft?.number ?? Math.max(0, ...policy.versions.map((version) => version.number)) + 1;
  // With no draft yet it is what this one starts from, so that two people never start two.
  const opened = useOpened(before ?? policy);
  const form = useSubmit(
    ['body', 'changeNote', 'fileId'],
    naming(topField, async () => {
      if (busy) throw new ProblemError(400, 'Wait for the file to finish uploading.');
      await opened((options) =>
        call(
          savePolicyDraft,
          {
            params: { policyId: policy.id },
            body: { body, fileId: file?.id ?? null, changeNote },
          },
          options,
        ),
      );
      setSaved(true);
    }),
  );
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: 'Policies', to: POLICIES_PATH },
          { label: policy.title, to: policyPath(policy.id) },
          { label: `Version ${String(number)}` },
        ]}
        title={`${policy.title}: version ${String(number)}`}
        description={
          first
            ? 'Write the policy, or upload it. Nobody else reads it until you record its approval.'
            : 'This starts from the version before. Nobody else reads it until you record its approval.'
        }
      />
      <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <TextArea
          form={form}
          id="body"
          label="What the policy says"
          optional
          rows={20}
          value={body}
          onChange={(value) => {
            setTouched(true);
            setBody(value);
          }}
        />
        <FileField
          file={file}
          onChange={(next) => {
            setTouched(true);
            setFile(next);
          }}
          onBusy={setBusy}
        />
        {!first && (
          <TextArea
            form={form}
            id="changeNote"
            label="What has changed"
            hint="Readers see this first, so they know what to look for."
            optional
            value={changeNote}
            onChange={(value) => {
              setTouched(true);
              setChangeNote(value);
            }}
          />
        )}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary" aria-disabled={form.pending || busy || undefined}>
            Save draft
          </Button>
          <LinkButton to={policyPath(policy.id)}>Cancel</LinkButton>
        </div>
      </form>
    </>
  );
}

function Loaded({ policyId }: { policyId: string }) {
  const { state, retry } = useLoad(loadPolicy, policyId);
  return (
    <WhenLoaded state={state} label="Loading the policy" retry={retry}>
      {(policy) => <Draft policy={policy} />}
    </WhenLoaded>
  );
}

export default function DraftPage() {
  return (
    <Gate permission="governance.policies.manage" title="Write a policy">
      <Loaded policyId={useParam('policyId')} />
    </Gate>
  );
}
