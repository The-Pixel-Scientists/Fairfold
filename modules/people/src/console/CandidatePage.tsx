// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One application: what they sent, what the panel gave them, their
// interviews and offers, why each choice was made, and every change.

import { apiBasePath, call } from '@pixel-scientists/domain/api';
import type {
  AuditEventPage,
  RecordHistoryQuery,
} from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  Link,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  SaidNotice,
  SummaryList,
  Tabs,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import {
  ConfirmDialog,
  count,
  counted,
  LinkButton,
  Section,
  useParam,
} from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  downloadCandidateFile,
  endedKinds,
  formatDay,
  formatInstantDay,
  formatInterview,
  formatPay,
  getCandidateHistory,
  returnSheet,
} from '../contracts/index.ts';
import type { Candidate, Offer, OfferCheck, Settings, Sheet } from '../contracts/index.ts';
import {
  AnswerDialog,
  CheckDialog,
  DetailsDialog,
  MoveDialog,
  OfferDialog,
} from './CandidateDialogs.tsx';
import { loadCandidate, loadCandidatePage } from './loaders.ts';
import { Gate } from './Page.tsx';
import { Files, Sent, SheetHeading, SheetView } from './parts.tsx';
import {
  CANDIDATES_PATH,
  candidatePath,
  candidatesOf,
  crmPersonPath,
  RECRUITMENT_PATH,
  scorePath,
  vacancyPath,
} from './paths.ts';
import { References } from './References.tsx';
import { candidateName, offerWords, stageTones } from './words.ts';

type Asking =
  | { kind: 'move' | 'offer' | 'answer' | 'details' }
  | { kind: 'check'; check: OfferCheck }
  | { kind: 'return'; sheet: Sheet };

function Application({ candidate, timeZone }: { candidate: Candidate; timeZone: string }) {
  const missing = candidate.documentsWanted.filter(({ required, sent }) => required && !sent);
  return (
    <div className="flex flex-col gap-stack">
      <Panel title="What they sent">
        <Sent message={candidate.message} answers={candidate.answers} />
      </Panel>
      <Panel title="Files">
        <div className="flex flex-col gap-3">
          {missing.length > 0 && !candidate.hidden && (
            <Notice tone="warning" title="Still to come">
              {missing.map(({ name }) => name).join(', ')}
            </Notice>
          )}
          {candidate.hidden ? (
            <p className="text-body text-muted">
              Files are not shown while names are hidden, because they usually say who sent them.
            </p>
          ) : candidate.documents.length === 0 ? (
            <p className="text-body text-muted">They have sent no files.</p>
          ) : (
            <Files
              documents={candidate.documents}
              timeZone={timeZone}
              href={(fileId) =>
                `${apiBasePath}${downloadCandidateFile.path
                  .replace(':candidateId', candidate.id)
                  .replace(':fileId', fileId)}`
              }
            />
          )}
        </div>
      </Panel>
      <Panel title="About the application">
        {candidate.appliedBefore && candidate.otherApplications.length === 0 && (
          <Notice title="This person has applied before for this job">
            Their other application is linked here once names are shown.
          </Notice>
        )}
        <SummaryList
          items={[
            {
              term: 'Job',
              value: <Link to={vacancyPath(candidate.vacancy.id)}>{candidate.vacancy.name}</Link>,
            },
            {
              term: candidate.source === 'portal' ? 'Applied' : 'Added',
              value: `${formatInstantDay(candidate.appliedAt, timeZone)}, ${candidate.source === 'portal' ? 'on the portal' : 'by staff'}`,
            },
            { term: 'Heard of the job from', value: candidate.heard?.name ?? 'Not said' },
            { term: 'Number for the panel', value: String(candidate.number) },
            ...(candidate.otherApplications.length === 0
              ? []
              : [
                  {
                    term: 'Also applied for this job as',
                    value: (
                      <span className="flex flex-wrap gap-x-3">
                        {candidate.otherApplications.map(({ id, number }) => (
                          <Link key={id} to={candidatePath(id)}>{`Number ${String(number)}`}</Link>
                        ))}
                      </span>
                    ),
                  },
                ]),
            ...(candidate.endedAt === null
              ? []
              : [
                  {
                    term: 'Application ended',
                    value: formatInstantDay(candidate.endedAt, timeZone),
                  },
                ]),
            ...(candidate.clearsOn === null
              ? []
              : [{ term: 'Record is deleted on', value: formatDay(candidate.clearsOn) }]),
          ]}
        />
      </Panel>
    </div>
  );
}

function Scores({
  candidate,
  onReturn,
}: {
  candidate: Candidate;
  onReturn: ((sheet: Sheet) => void) | null;
}) {
  const top = candidate.scoreWords.length - 1;
  return (
    <Section title="Scores">
      {candidate.sheetsHeldBack > 0 && (
        <Notice title="Some scores are held back from you">
          {`${counted(candidate.sheetsHeldBack, 'person has', 'people have')} sent scores. You see them once you send your own.`}
        </Notice>
      )}
      {candidate.sheets.length === 0 ? (
        candidate.sheetsHeldBack === 0 && (
          <p className="text-body text-muted">Nobody has sent scores for them yet.</p>
        )
      ) : (
        <ul className="flex flex-col gap-stack">
          {candidate.sheets.map((sheet) => (
            <li key={sheet.id} className="flex flex-col gap-3 border-b border-divider pb-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <SheetHeading sheet={sheet} top={top} />
                {/* Scores go back only while the candidate is still at the step they were for. */}
                {onReturn !== null && sheet.step === candidate.stage.kind && (
                  <Button
                    onClick={() => {
                      onReturn(sheet);
                    }}
                  >
                    Return to them{' '}
                    <span className="sr-only">{sheet.scorer ?? 'someone no longer here'}</span>
                  </Button>
                )}
              </div>
              <SheetView
                sheet={sheet}
                criteria={candidate.criteria}
                scoreWords={candidate.scoreWords}
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function OfferView({ offer, timeZone }: { offer: Offer; timeZone: string }) {
  const said = offerWords[offer.status];
  return (
    <li className="flex flex-col gap-3">
      <div>
        <Tag tone={said.tone}>{said.label}</Tag>
      </div>
      <SummaryList
        items={[
          {
            term: 'Made',
            value: `${formatInstantDay(offer.madeAt, timeZone)} by ${offer.madeBy ?? 'someone no longer here'}`,
          },
          {
            term: 'Pay',
            value:
              offer.salaryMinor === null
                ? 'Not said'
                : formatPay(offer.salaryMinor, offer.currency, offer.salaryPer),
          },
          {
            term: 'Starts on',
            value: offer.startsOn === null ? 'Not said' : formatDay(offer.startsOn),
          },
          {
            term: 'Reply by',
            value: offer.replyBy === null ? 'No last day' : formatDay(offer.replyBy),
          },
          ...(offer.terms === ''
            ? []
            : [
                {
                  term: 'What it says',
                  value: <span className="whitespace-pre-line">{offer.terms}</span>,
                },
              ]),
          ...(offer.answeredAt === null
            ? []
            : [{ term: 'Answered', value: formatInstantDay(offer.answeredAt, timeZone) }]),
          ...(offer.answerNote === ''
            ? []
            : [
                {
                  term: 'Note',
                  value: <span className="whitespace-pre-line">{offer.answerNote}</span>,
                },
              ]),
        ]}
      />
    </li>
  );
}

function InterviewsAndOffers({
  candidate,
  timeZone,
  onCheck,
}: {
  candidate: Candidate;
  timeZone: string;
  onCheck: ((check: OfferCheck) => void) | null;
}) {
  return (
    <div className="flex flex-col gap-stack">
      <Panel title="Interviews">
        {candidate.slots.length === 0 ? (
          <p className="text-body text-muted">
            {candidate.stage.kind === 'interview'
              ? 'No time yet. Book them in from the job’s interview times.'
              : 'None.'}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {candidate.slots.map((slot) => (
              <li
                key={slot.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2 text-body"
              >
                <span className="flex flex-col">
                  <span className="text-ink">{formatInterview(slot, timeZone)}</span>
                  <span className="text-sm text-muted">
                    {[slot.stage, slot.place].filter((part) => part !== '').join(', ')}
                  </span>
                </span>
                {slot.outcome !== null && (
                  <Tag tone={slot.outcome === 'came' ? 'success' : 'warning'}>
                    {slot.outcome === 'came' ? 'Came' : 'Did not come'}
                  </Tag>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Offers">
        {candidate.offers.length === 0 ? (
          <p className="text-body text-muted">No offer has been made.</p>
        ) : (
          <ul className="flex flex-col gap-6">
            {candidate.offers.map((offer) => (
              <OfferView key={offer.id} offer={offer} timeZone={timeZone} />
            ))}
          </ul>
        )}
      </Panel>
      {candidate.checks.length > 0 && (
        <Panel title="To see before they start">
          <div className="flex flex-col gap-3">
            <p className="max-w-prose text-body text-muted">
              That each was seen, by whom, the day and its level. What it says is never kept here.
            </p>
            <ul className="flex flex-col divide-y divide-divider">
              {candidate.checks.map((check) => (
                <li
                  key={check.itemId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2"
                >
                  <span className="flex flex-col text-body">
                    <span className="text-ink">{check.name}</span>
                    <span className="text-sm text-muted">
                      {check.seenOn === null
                        ? 'Not seen yet'
                        : [
                            `Seen ${formatDay(check.seenOn)} by ${check.seenBy ?? 'someone no longer here'}`,
                            ...(check.level === '' ? [] : [check.level]),
                          ].join(', ')}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Tag tone={check.seenOn === null ? 'warning' : 'success'}>
                      {check.seenOn === null ? 'To see' : 'Seen'}
                    </Tag>
                    {onCheck !== null && (
                      <Button
                        onClick={() => {
                          onCheck(check);
                        }}
                      >
                        {check.seenOn === null ? 'Record' : 'Correct'}{' '}
                        <span className="sr-only">{check.name}</span>
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}
    </div>
  );
}

function Moves({ candidate, timeZone }: { candidate: Candidate; timeZone: string }) {
  return (
    <Section title="How they got here">
      <p className="max-w-prose text-body text-muted">
        Each choice, who made it and why. Newest first.
      </p>
      <ol className="flex flex-col gap-4 border-s border-divider ps-4">
        {candidate.moves.map((move) => (
          <li key={move.id} className="text-body text-ink">
            <span className="font-medium">
              {move.from === null || move.from === move.to ? move.to : `${move.from} to ${move.to}`}
            </span>
            <span className="block text-sm text-muted">
              {`${formatInstantDay(move.at, timeZone)}, ${move.by ?? 'by them, on the portal'}`}
            </span>
            {move.reason !== null && <span className="mt-1 block">{move.reason}</span>}
            {move.note !== '' && (
              <span className="mt-1 block max-w-prose whitespace-pre-line">{move.note}</span>
            )}
          </li>
        ))}
      </ol>
    </Section>
  );
}

const SEEN_BY = 'people.offer_check.seen_by';

/**
 * Who saw a check, by name. The log keeps them by id, and whoever saw one is
 * whoever recorded it, so an event nearby names them.
 */
function withSeenBy(page: AuditEventPage): AuditEventPage {
  const names = new Map(
    page.events.flatMap(({ actor }) =>
      actor.kind === 'staff' && actor.name !== null
        ? [[actor.membershipId, actor.name] as const]
        : [],
    ),
  );
  const name = (id: unknown) =>
    typeof id === 'string' ? (names.get(id) ?? 'A team member') : null;
  return {
    ...page,
    events: page.events.map((event) => {
      const seen = event.changes[SEEN_BY];
      return seen === undefined
        ? event
        : {
            ...event,
            changes: {
              ...event.changes,
              [SEEN_BY]: { before: name(seen.before), after: name(seen.after) },
            },
          };
    }),
  };
}

function History({ candidateId }: { candidateId: string }) {
  const load = useCallback(
    async (query: RecordHistoryQuery) =>
      withSeenBy(await call(getCandidateHistory, { params: { candidateId }, query })),
    [candidateId],
  );
  return <RecordHistory load={load} what="this candidate" />;
}

function CandidateView({ initial, settings }: { initial: Candidate; settings: Settings }) {
  const manage = useCan('people.candidates.manage');
  const score = useCan('people.panel.score');
  const crm = useCan('crm.records.read');
  const timeZone = useTenantTimeZone();
  const [candidate, setCandidate] = useState(initial);
  const [changes, setChanges] = useState(0);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState('');
  const name = candidateName(candidate);
  useRecordTitle(name);
  const close = () => {
    setAsking(null);
  };
  const saved = (words: string) => (next: Candidate) => {
    setCandidate(next);
    setChanges(changes + 1);
    setSaid(words);
    setAsking(null);
  };
  const { person, stage, hidden } = candidate;
  const cleared = candidate.clearedAt !== null;
  const open = manage && !cleared;
  const ended = endedKinds.includes(stage.kind);
  const offer = candidate.offers.find(({ status }) => status === 'made' || status === 'accepted');
  const step = stage.kind === 'interview' ? 'interview' : 'sift';
  const toScore = score && (hidden || candidate.sheetsHeldBack > 0);
  const button = (label: string, kind: 'move' | 'offer' | 'answer' | 'details', main = false) => (
    <Button
      {...(main ? { variant: 'primary' as const } : {})}
      onClick={() => {
        setAsking({ kind });
      }}
    >
      {label}
    </Button>
  );
  const dialog = { candidate, onClose: close };
  return (
    <>
      <PageHeader
        title={name}
        eyebrow={<Tag tone={stageTones[stage.kind]}>{stage.name}</Tag>}
        description={
          <>
            {`${candidate.vacancy.name}. At this stage since ${formatInstantDay(candidate.stageSince, timeZone)}. `}
            {person?.current === true && crm && (
              <Link to={crmPersonPath(person.personId)}>Their record in CRM</Link>
            )}
          </>
        }
        breadcrumbs={[
          { label: 'Recruitment', to: RECRUITMENT_PATH },
          { label: 'Candidates', to: CANDIDATES_PATH },
          { label: candidate.vacancy.name, to: candidatesOf(candidate.vacancy.id) },
          { label: name },
        ]}
        actions={
          <>
            {open && button('Move', 'move', true)}
            {open && !ended && !hidden && offer === undefined && button('Offer the job', 'offer')}
            {open &&
              offer !== undefined &&
              button(offer.status === 'made' ? 'Record their answer' : 'Withdraw offer', 'answer')}
            {open && !hidden && button('Change details', 'details')}
            {toScore && <LinkButton to={scorePath(candidate.id, step)}>Score them</LinkButton>}
          </>
        }
      />
      <SaidNotice>{said}</SaidNotice>
      {cleared && (
        <Notice title="Their record has been deleted">
          They asked for it, or your settings did, some time after the application ended. The
          figures still count them, and nothing here says who they were.
        </Notice>
      )}
      {hidden && (
        <Notice title="Who they are is hidden from you">
          You are on the panel, and shortlisting is not finished. You see their name, files and any
          note once it is.
        </Notice>
      )}
      {!cleared && person?.current === false && (
        <Notice tone="warning" title="This person is no longer on record">
          Their details were erased or their record was merged.
        </Notice>
      )}
      {candidate.note !== '' && (
        <Notice title="Working note">
          <span className="whitespace-pre-line">{candidate.note}</span>
        </Notice>
      )}
      <Tabs
        label="Candidate sections"
        tabs={[
          {
            id: 'application',
            label: 'Application',
            content: <Application candidate={candidate} timeZone={timeZone} />,
          },
          {
            id: 'scores',
            label: `Scores (${count(candidate.sheets.length + candidate.sheetsHeldBack)})`,
            content: (
              <Scores
                candidate={candidate}
                onReturn={
                  open
                    ? (sheet) => {
                        setAsking({ kind: 'return', sheet });
                      }
                    : null
                }
              />
            ),
          },
          {
            id: 'interviews',
            label: 'Interviews and offer',
            content: (
              <InterviewsAndOffers
                candidate={candidate}
                timeZone={timeZone}
                onCheck={
                  open
                    ? (check) => {
                        setAsking({ kind: 'check', check });
                      }
                    : null
                }
              />
            ),
          },
          ...(manage && !hidden && !cleared
            ? [
                {
                  id: 'references',
                  label: 'References',
                  content: (
                    <References
                      candidateId={candidate.id}
                      mayAsk={!ended || stage.kind === 'hired'}
                    />
                  ),
                },
              ]
            : []),
          {
            id: 'moves',
            label: 'Choices made',
            content: <Moves candidate={candidate} timeZone={timeZone} />,
          },
          // Who did what to an application would say who sent it.
          ...(hidden
            ? []
            : [
                {
                  id: 'history',
                  label: 'History',
                  content: <History key={changes} candidateId={candidate.id} />,
                },
              ]),
        ]}
      />
      {asking?.kind === 'move' && (
        <MoveDialog
          candidates={[candidate]}
          settings={settings}
          onSaved={async (_, stageName) => {
            saved(`They are now at “${stageName}”.`)(await loadCandidate(candidate.id));
          }}
          onClose={close}
        />
      )}
      {asking?.kind === 'offer' && (
        <OfferDialog {...dialog} settings={settings} onSaved={saved('The offer is made.')} />
      )}
      {asking?.kind === 'answer' && <AnswerDialog {...dialog} onSaved={saved('Recorded.')} />}
      {asking?.kind === 'details' && (
        <DetailsDialog
          {...dialog}
          settings={settings}
          onSaved={saved('Their details are saved.')}
        />
      )}
      {asking?.kind === 'check' && (
        <CheckDialog {...dialog} check={asking.check} onSaved={saved('Recorded.')} />
      )}
      {asking?.kind === 'return' && (
        <ConfirmDialog
          title="Return these scores?"
          description={`${asking.sheet.scorer ?? 'Whoever gave them'} can change them and send them again. Until then they do not count.`}
          submit="Return scores"
          onClose={close}
          action={async () => {
            saved('The scores are returned.')(
              await call(returnSheet, {
                params: { candidateId: candidate.id, sheetId: asking.sheet.id },
              }),
            );
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadCandidatePage, useParam('candidateId'));
  return (
    <WhenLoaded state={state} label="Loading the candidate" retry={retry}>
      {({ candidate, settings }) => (
        <CandidateView key={candidate.id} initial={candidate} settings={settings} />
      )}
    </WhenLoaded>
  );
}

export default function CandidatePage() {
  return (
    <Gate permission="people.candidates.read" title="Candidate">
      <Loaded />
    </Gate>
  );
}
