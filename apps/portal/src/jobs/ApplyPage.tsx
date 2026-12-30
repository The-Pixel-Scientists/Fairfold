// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applying for one job: its form, if it has one, or a message. Files are
// added on the application's own page once it is sent, so a slow upload
// never holds the application up.

import { applyForJob, getJobApplyState, MAX_MESSAGE } from '@pixel-scientists/people/contracts';
import type { JobApplyState } from '@pixel-scientists/people/contracts';
import {
  ErrorSummary,
  FormField,
  Link,
  Select,
  Textarea,
  buttonLook,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { SubmitButton } from '../auth/fields.tsx';
import { QuestionsFirst } from '../own/QuestionsFirst.tsx';
import { OwnScreen } from '../own/parts.tsx';
import { PageColumn } from '../PageColumn.tsx';
import { savedPath } from '../party/Saved.tsx';
import { useDraft } from '../party/drafts.ts';
import { useRead } from '../party/useRead.ts';
import { JOBS_PATH, jobApplicationPath, jobPath } from '../paths.ts';
import { PortalBreadcrumbs } from '../PortalBreadcrumbs.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { JobPageFrame } from './parts.tsx';

/** The words before someone writes, where the people shortlisting are not told who they are. */
const UNNAMED =
  'The people shortlisting will not see your name or how to contact you, so leave them out of what you write.';

function Heard({
  job,
  value,
  onChange,
}: {
  job: JobApplyState;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <FormField id="heard" label="How did you hear about this job? (optional)">
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        <option value="">Choose one</option>
        {job.heard.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

const nothingToCome = (job: JobApplyState): boolean =>
  job.documents.length === 0 && job.refereesWanted === 0;

function ToCome({ job }: { job: JobApplyState }) {
  if (nothingToCome(job)) return null;
  const { refereesWanted: referees } = job;
  return (
    <div className="flex max-w-prose flex-col gap-2 text-body text-ink">
      <p>Once you have applied, we will ask you to add:</p>
      <ul role="list" className="flex list-disc flex-col gap-1 pl-6 marker:text-muted">
        {job.documents.map(({ name, required }) => (
          <li key={name} className="pl-1 [overflow-wrap:anywhere]">
            {required ? name : `${name} (optional)`}
          </li>
        ))}
        {referees > 0 && (
          <li className="pl-1">
            {referees === 1
              ? 'someone who can give you a reference'
              : `${String(referees)} people who can give you a reference`}
          </li>
        )}
      </ul>
    </div>
  );
}

const sentPath = (candidateId: string) => savedPath(jobApplicationPath(candidateId), 'job-applied');

/** A job with no form: say why, and apply. */
function MessageForm({ job }: { job: JobApplyState }) {
  const navigate = useNavigate();
  const draft = useDraft(`job-apply:${job.id}`, { message: '', heard: '' });
  const { message, heard } = draft.values;
  const form = useSubmit(['message', 'heard'], async () => {
    const { id } = await callApi(applyForJob, {
      params: { vacancyId: job.id },
      body: { message, heardId: heard === '' ? null : heard },
    });
    draft.discard();
    navigate(sentPath(id));
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {job.blind && <p className="text-body text-ink">{UNNAMED}</p>}
      <FormField
        id="message"
        label="Why are you applying for this job?"
        hint="Say how what you have done meets what the job asks for, with examples."
        error={form.errorFor('message')}
      >
        <Textarea
          rows={14}
          maxLength={MAX_MESSAGE}
          value={message}
          onChange={(event) => {
            draft.change({ ...draft.values, message: event.currentTarget.value });
          }}
        />
      </FormField>
      {job.heard.length > 0 && (
        <Heard
          job={job}
          value={heard}
          onChange={(value) => {
            draft.change({ ...draft.values, heard: value });
          }}
        />
      )}
      <ToCome job={job} />
      <SubmitButton pending={form.pending} label="Send application" pendingLabel="Sending…" />
    </form>
  );
}

/** A job with a form. The form brings its own heading. */
function WithForm({ job, formId }: { job: JobApplyState; formId: string }) {
  const navigate = useNavigate();
  const [heard, setHeard] = useState('');
  return (
    <PageColumn>
      <PortalBreadcrumbs
        items={[
          homeCrumb,
          { label: 'Jobs', to: JOBS_PATH },
          { label: job.title, to: jobPath(job.id) },
          { label: 'Apply' },
        ]}
      />
      {job.blind && !job.answered && <p className="max-w-prose text-body text-ink">{UNNAMED}</p>}
      <QuestionsFirst
        about={job.title}
        formId={formId}
        answered={job.answered}
        {...(job.heard.length === 0 && nothingToCome(job)
          ? {}
          : {
              last: (
                <>
                  {job.heard.length > 0 && <Heard job={job} value={heard} onChange={setHeard} />}
                  <ToCome job={job} />
                </>
              ),
            })}
        apply={async () => {
          const { id } = await callApi(applyForJob, {
            params: { vacancyId: job.id },
            body: { message: '', heardId: heard === '' ? null : heard },
          });
          navigate(sentPath(id));
        }}
      />
    </PageColumn>
  );
}

function Apply() {
  const { vacancyId = '' } = useParams();
  const readState = useCallback(
    () => callApi(getJobApplyState, { params: { vacancyId } }),
    [vacancyId],
  );
  const { read, retry } = useRead(readState);
  const job = read.status === 'ready' ? read.data : null;

  if (job?.applicationId === null && job.formId !== null) {
    return <WithForm job={job} formId={job.formId} />;
  }
  return (
    <JobPageFrame
      title={job === null ? 'Apply for a job' : `Apply: ${job.title}`}
      read={read}
      retry={retry}
      missing={{
        text: 'This job is not taking applications any more.',
        to: JOBS_PATH,
        link: 'See the jobs open now',
      }}
    >
      {(state) =>
        state.applicationId === null ? (
          <MessageForm job={state} />
        ) : (
          <>
            <p className="max-w-prose text-lg text-ink">You have already applied for this job.</p>
            <div>
              <Link
                to={jobApplicationPath(state.applicationId)}
                {...buttonLook('primary', 'w-full sm:w-auto')}
              >
                See your application
              </Link>
            </div>
          </>
        )
      }
    </JobPageFrame>
  );
}

export default function ApplyPage() {
  return (
    <OwnScreen>
      <Apply />
    </OwnScreen>
  );
}
