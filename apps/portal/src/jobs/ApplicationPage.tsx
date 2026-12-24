// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One of someone's own job applications: what is waiting for them first (an
// offer, an interview time, files), then where it stands, what they sent and
// each step so far.

import { apiBasePath, upload } from '@pixel-scientists/domain/api';
import { MAX_FILE_BYTES, fileTypes } from '@pixel-scientists/domain/files';
import {
  MAX_FILES,
  addMyDocument,
  answerMyOffer,
  chooseMyInterview,
  formatDay,
  formatInstantDay,
  formatInterview,
  formatPay,
  getMyApplication,
  getMyDocument,
  removeMyDocument,
  withdrawMyApplication,
} from '@pixel-scientists/people/contracts';
import type { MyApplication } from '@pixel-scientists/people/contracts';
import {
  AddToCalendar,
  Button,
  Dialog,
  FileQuestion,
  Link,
  Tag,
  Textarea,
  FormField,
  buttonLook,
  useLeaveGuard,
  useParams,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { helpers } from '../apply/helpers.ts';
import { Block, PageTitle, Paragraphs } from '../apply/parts.tsx';
import { useOwnFiles } from '../own/files.ts';
import { AskFirst, Facts, OwnScreen, Said, Standing, useChange } from '../own/parts.tsx';
import type { Change } from '../own/parts.tsx';
import { SavedNotice } from '../party/Saved.tsx';
import { useRead } from '../party/useRead.ts';
import { JOB_APPLICATIONS_PATH, jobApplicationPath, jobEqualityPath } from '../paths.ts';
import { JobPageFrame } from './parts.tsx';

interface PartProps {
  application: MyApplication;
  change: Change<MyApplication>;
}

const highlighted = 'flex flex-col gap-4 rounded-lg border border-divider bg-info-soft p-5 sm:p-6';

type Answer = 'accept' | 'decline';

function OfferAnswer({ application, change }: PartProps) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [note, setNote] = useState('');
  const send = (chosen: Answer) => {
    void change
      .run(
        () =>
          callApi(answerMyOffer, {
            params: { candidateId: application.id },
            body: { answer: chosen, note },
          }),
        chosen === 'accept'
          ? 'You have accepted the offer. We will be in touch about what happens next.'
          : 'You have turned the offer down. Thank you for telling us.',
      )
      .then(() => {
        setAnswer(null);
      });
  };
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      <Button
        variant="primary"
        className="w-full sm:w-auto"
        onClick={() => {
          setAnswer('accept');
        }}
      >
        Accept the offer
      </Button>
      <Button
        className="w-full sm:w-auto"
        onClick={() => {
          setAnswer('decline');
        }}
      >
        Turn it down
      </Button>
      <Dialog
        open={answer !== null}
        onOpenChange={(open) => {
          if (!open && !change.pending) setAnswer(null);
        }}
        title={answer === 'decline' ? 'Turn this offer down?' : 'Accept this offer?'}
        description={
          answer === 'decline'
            ? 'This ends your application. You cannot change your answer afterwards.'
            : 'We will be told straight away. You cannot change your answer afterwards.'
        }
        actions={
          <>
            <Button
              variant={answer === 'decline' ? 'danger' : 'primary'}
              aria-disabled={change.pending || undefined}
              onClick={() => {
                if (answer !== null) send(answer);
              }}
            >
              {answer === 'decline' ? 'Turn it down' : 'Accept the offer'}
            </Button>
            <Button
              onClick={() => {
                setAnswer(null);
              }}
            >
              Not yet
            </Button>
          </>
        }
      >
        <FormField id="offer-note" label="Anything to tell us (optional)">
          <Textarea
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(event) => {
              setNote(event.currentTarget.value);
            }}
          />
        </FormField>
      </Dialog>
    </div>
  );
}

const offerStanding = {
  made: { tone: 'warning', words: 'Waiting for your answer' },
  accepted: { tone: 'success', words: 'You accepted' },
  declined: { tone: 'neutral', words: 'You turned it down' },
  withdrawn: { tone: 'neutral', words: 'No longer open' },
} as const;

function Offer({ application, change }: PartProps) {
  const { offer } = application;
  if (offer === null) return null;
  const waiting = application.toDo.includes('offer');
  const { tone, words } = offerStanding[offer.status];
  const late = offer.status === 'made' && !waiting;
  const facts = [
    {
      term: 'Pay',
      words:
        offer.salaryMinor === null
          ? ''
          : formatPay(offer.salaryMinor, offer.currency, offer.salaryPer),
    },
    { term: 'Start date', words: offer.startsOn === null ? '' : formatDay(offer.startsOn) },
    { term: 'Reply by', words: offer.replyBy === null ? '' : formatDay(offer.replyBy) },
  ].filter((fact) => fact.words !== '');
  return (
    <Block title="Your offer" {...(waiting ? { className: highlighted } : {})}>
      <div>
        <Tag tone={late ? 'neutral' : tone}>{late ? 'The day to reply has passed' : words}</Tag>
      </div>
      <Facts facts={facts} className="flex flex-col gap-3 sm:grid sm:grid-cols-3 sm:gap-x-6" />
      {offer.terms !== '' && <Paragraphs text={offer.terms} />}
      {waiting && <OfferAnswer application={application} change={change} />}
      {late && (
        <p className="max-w-prose text-body text-ink">
          Contact us if you would still like the job.
        </p>
      )}
    </Block>
  );
}

function Interview({ application, change }: PartProps) {
  const { interview, slots, timeZone, id } = application;
  const [changing, setChanging] = useState(false);
  const [now] = useState(() => Date.now());
  if (interview === null && slots.length === 0) return null;
  const choosing = slots.length > 0 && (interview === null || changing);
  return (
    <Block title="Your interview" {...(interview === null ? { className: highlighted } : {})}>
      {interview !== null && (
        <div className="flex flex-col gap-1 text-body text-ink">
          <p className="font-semibold">{formatInterview(interview, timeZone)}</p>
          {interview.place !== '' && (
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{interview.place}</p>
          )}
        </div>
      )}
      {interview !== null && Date.parse(interview.endsAt) > now && (
        <AddToCalendar
          entries={[
            {
              id: `interview-${interview.id}`,
              title: `Interview: ${application.job}`,
              when: { startsAt: interview.startsAt, endsAt: interview.endsAt },
              place: interview.place,
              to: jobApplicationPath(id),
            },
          ]}
          className="w-full sm:w-auto"
        />
      )}
      {interview !== null && slots.length > 0 && !changing && (
        <div>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              setChanging(true);
            }}
          >
            Choose another time
          </Button>
        </div>
      )}
      {choosing && (
        <>
          <p className="max-w-prose text-body text-ink">
            {interview === null
              ? 'Choose the time that suits you. You can change it later while other times are free.'
              : 'Choosing another time gives up the one you have.'}
          </p>
          <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
            {slots.map((slot) => {
              const when = formatInterview(slot, timeZone);
              return (
                <li
                  key={slot.id}
                  className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="text-body font-medium text-ink">{when}</p>
                    {slot.place !== '' && (
                      <p className="text-body text-muted [overflow-wrap:anywhere]">{slot.place}</p>
                    )}
                  </div>
                  <Button
                    className="w-full shrink-0 sm:w-auto"
                    aria-disabled={change.pending || undefined}
                    onClick={() => {
                      void change
                        .run(
                          () =>
                            callApi(chooseMyInterview, {
                              params: { candidateId: id, slotId: slot.id },
                            }),
                          `Your interview is ${when}.`,
                        )
                        .then((done) => {
                          if (done) setChanging(false);
                        });
                    }}
                  >
                    Choose <span className="sr-only">{when}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Block>
  );
}

const fileHref = (candidateId: string, fileId: string): string =>
  `${apiBasePath}${getMyDocument.path
    .replace(':candidateId', encodeURIComponent(candidateId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

/** The files the job asks for. They can change until shortlisting is over. */
function Documents({ application }: { application: MyApplication }) {
  const { id, documentsWanted, documentsOpen } = application;
  const attached = useOwnFiles(
    {
      send: async (itemId, file, options) => ({
        fieldId: itemId,
        ...(await upload(addMyDocument, { params: { candidateId: id, itemId } }, file, options)),
      }),
      remove: (fileId) => callApi(removeMyDocument, { params: { candidateId: id, fileId } }),
      hrefFor: (fileId) => fileHref(id, fileId),
    },
    application.documents.map((document) => ({ ...document, fieldId: document.item.id })),
  );
  const [refused, setRefused] = useState<Readonly<Record<string, readonly string[]>>>({});
  useLeaveGuard(
    attached.uploading,
    'A file is still being added. If you leave this page, it will not be.',
  );
  if (documentsWanted.length === 0) return null;
  return (
    <Block title="Your files">
      {!documentsOpen && (
        <p className="max-w-prose text-body text-muted">
          Files can no longer be added or taken out, because shortlisting has moved on.
        </p>
      )}
      <div className="flex max-w-prose flex-col gap-8">
        {documentsWanted.map(({ id: itemId, name, required }) => (
          <FileQuestion
            key={itemId}
            field={{
              id: itemId,
              type: 'file',
              label: name,
              required,
              allowedTypes: [...fileTypes],
              maxBytes: MAX_FILE_BYTES,
              maxFiles: MAX_FILES,
            }}
            files={{ ...attached.form, readOnly: !documentsOpen }}
            errors={refused[itemId] ?? []}
            onRefused={(messages) => {
              setRefused((current) => ({ ...current, [itemId]: messages }));
            }}
            helpers={helpers}
          />
        ))}
      </div>
      {attached.removeFailed && (
        <p role="alert" className="text-body font-medium text-danger">
          We could not take the file out. Check your connection and try again.
        </p>
      )}
    </Block>
  );
}

function StepsSoFar({ application }: { application: MyApplication }) {
  const { steps, timeZone } = application;
  if (steps.length === 0) return null;
  return (
    <Block title="What has happened so far">
      <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
        {steps.map((step, index) => (
          <li
            key={`${step.at}:${String(index)}`}
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-body"
          >
            <span className="text-ink [overflow-wrap:anywhere]">{step.words}</span>
            <span className="text-muted">{formatInstantDay(step.at, timeZone)}</span>
          </li>
        ))}
      </ol>
    </Block>
  );
}

function Mine({ first }: { first: MyApplication }) {
  const change = useChange(first);
  const application = change.data;
  const { id, job, standing, ended, timeZone } = application;
  return (
    <>
      <PageTitle title={job} />
      <Said said={change.said} />
      <div className="flex flex-col items-start gap-2">
        <Standing words={standing} />
        <p className="text-body text-muted">
          {`Applied ${formatInstantDay(application.appliedAt, timeZone)}`}
        </p>
      </div>
      <Offer application={application} change={change} />
      {!ended && <Interview application={application} change={change} />}
      {(!ended || application.documents.length > 0) && <Documents application={application} />}
      {application.asksMonitoring && (
        <Block title="Equality monitoring">
          <p className="max-w-prose text-body text-ink">
            A few optional questions help us count who applies. They have no effect on your
            application. If you have answered them, you can read or withdraw your answers.
          </p>
          <div>
            <Link to={jobEqualityPath(id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
              Equality monitoring questions
            </Link>
          </div>
        </Block>
      )}
      <StepsSoFar application={application} />
      {application.message !== '' && (
        <Block title="What you sent">
          <Paragraphs text={application.message} />
        </Block>
      )}
      {application.deletedOn !== null && (
        <p className="max-w-prose text-body text-muted">
          {`We will delete what we hold about this application after ${formatDay(application.deletedOn)}.`}
        </p>
      )}
      {application.canWithdraw && (
        <div>
          <AskFirst
            label="Withdraw application"
            about={`for ${job}`}
            title="Withdraw this application?"
            description={`We will stop looking at your application for ${job}. You cannot undo this, but you can apply again while the job is open.`}
            confirm="Withdraw application"
            keep="Keep my application"
            pending={change.pending}
            action={() =>
              change.run(
                () => callApi(withdrawMyApplication, { params: { candidateId: id } }),
                'Your application is withdrawn.',
              )
            }
          />
        </div>
      )}
    </>
  );
}

function Application() {
  const { candidateId = '' } = useParams();
  const readOne = useCallback(
    () => callApi(getMyApplication, { params: { candidateId } }),
    [candidateId],
  );
  const { read, retry } = useRead(readOne);
  return (
    <JobPageFrame
      title={read.status === 'ready' ? read.data.job : 'Your job application'}
      intro={<SavedNotice />}
      read={read}
      retry={retry}
      missing={{
        text: 'We cannot find this application. It may have been deleted, as we said it would be.',
        to: JOB_APPLICATIONS_PATH,
        link: 'See your job applications',
      }}
    >
      {(application) => <Mine first={application} />}
    </JobPageFrame>
  );
}

export default function ApplicationPage() {
  return (
    <OwnScreen>
      <Application />
    </OwnScreen>
  );
}
