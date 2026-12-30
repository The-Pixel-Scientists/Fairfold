// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending an organisation's Fairfold profile with an application (ADR 0084),
// where the funder offers it. The applicant gets a code here, and somebody
// at the organisation enters it in their own Fairfold workspace, chooses
// what goes and approves it. It is one more way to answer, never a part of
// the application that must be done, so a page that cannot read it leaves
// it out.

import { ProblemError } from '@pixel-scientists/domain/api';
import type { Application } from '@pixel-scientists/grants/contracts';
import {
  getApplicantShare,
  makeApplicantCode,
  profileSectionLabels,
} from '@pixel-scientists/passport/contracts';
import type { ApplicantCode, ApplicantShare } from '@pixel-scientists/passport/contracts';
import { Button, Notice } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { dateOf } from './format.ts';
import { Block } from './parts.tsx';

function Asked({ sections, documents }: Pick<ApplicantShare, 'sections' | 'documents'>) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body font-medium text-ink">What we would like from it</p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-ink">
        {sections.map((section) => (
          <li key={section}>{profileSectionLabels[section]}</li>
        ))}
        {documents.map(({ name, needed }) => (
          <li key={name}>{needed ? name : `${name}, if you have it`}</li>
        ))}
      </ul>
    </div>
  );
}

function Share({
  applicationId,
  share,
  unsent,
}: {
  applicationId: string;
  share: ApplicantShare;
  /** The application is still being written, so sending a profile does not finish it. */
  unsent: boolean;
}) {
  const [made, setMade] = useState<ApplicantCode | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');

  async function make() {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      setMade(await callApi(makeApplicantCode, { params: { applicationId } }));
    } catch (error) {
      setProblem(
        error instanceof ProblemError
          ? error.detail
          : 'We could not make a code. Check your connection and try again.',
      );
    } finally {
      setPending(false);
    }
  }

  if (made === null && share.state === 'open' && share.opened) {
    return (
      <Notice title="Your organisation has this request">
        Somebody there now chooses what to send, in your organisation&apos;s own Fairfold workspace.
      </Notice>
    );
  }
  const received = share.state === 'received';
  return (
    <>
      {received && (
        <Notice tone="success" title="We have your organisation's profile">
          We keep it as you sent it. You can send a newer one if something has changed.
        </Notice>
      )}
      <p className="max-w-prose text-body text-ink">
        If your organisation keeps its profile in Fairfold, you can send it to us instead of typing
        the same details again. You choose what goes, and nothing is sent until somebody there
        approves it.{unsent && ' You still need to finish this application.'}
      </p>
      <Asked sections={share.sections} documents={share.documents} />
      {made === null ? (
        <div>
          <Button onClick={() => void make()} aria-disabled={pending || undefined}>
            {received ? 'Get a code for a newer profile' : 'Get a code'}
          </Button>
        </div>
      ) : (
        <Notice tone="success" title="Copy this code now. We do not show it again.">
          <p className="font-mono text-lg tracking-wider break-words text-ink">{made.code}</p>
          <p>
            Enter it in your organisation&apos;s Fairfold workspace, under Organisation Profile,
            Shares. It works once, until {dateOf(`${made.closesOn}T12:00:00Z`)}. If you lose it,
            come back here for another.
          </p>
        </Notice>
      )}
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
    </>
  );
}

export function ProfileShare({ application }: { application: Application }) {
  const { id, appliesAs, status } = application;
  const load = useCallback(async () => {
    if (appliesAs === 'individual') return null;
    try {
      return await callApi(getApplicantShare, { params: { applicationId: id } });
    } catch {
      return null;
    }
  }, [id, appliesAs]);
  const { read } = useRead(load);
  if (read.status !== 'ready' || read.data?.offered !== true) return null;
  return (
    <Block title="Send your organisation's profile">
      <Share
        applicationId={id}
        share={read.data}
        unsent={status === 'in_progress' || status === 'changes_requested'}
      />
    </Block>
  );
}
