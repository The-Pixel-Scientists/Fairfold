// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who may vote (#119): people listed by email address, printed codes, and
// those who signed up. While voting is open nobody here can see who has
// voted, because the API does not say.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  EmptyState,
  FileDrop,
  FormField,
  Input,
  Notice,
  Panel,
  Select,
  SummaryList,
  Tag,
  Textarea,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { fileWords } from '@pixel-scientists/ui/tool';
import { useCallback, useMemo, useState } from 'react';

import {
  addVoters,
  createVoteCodes,
  listVoters,
  removeVoter,
  sendVoteLinks,
  VOTE_LIMITS,
  voteMessages,
  voterRoutes,
} from '../../contracts/index.ts';
import type { VoteDetail, Voter, VoterQuery, VoterRoute } from '../../contracts/index.ts';
import { countOf } from '../assessment/words.ts';
import { formatMoment } from '../programme/format.ts';
import { refuse } from '../programme/problems.ts';
import { box, FormFrame, useVoteForm } from './parts.tsx';
import type { PartProps } from './parts.tsx';
import { votersIn } from './voterText.ts';
import { number } from './words.ts';

/** "lines 3, 7 and 12", or the first five and how many more. */
export function lineWords(lines: readonly number[]): string {
  const shown = lines.slice(0, 5).map(String);
  const more = lines.length - shown.length;
  if (more > 0) return `lines ${shown.join(', ')} and ${String(more)} more`;
  if (shown.length === 1) return `line ${shown[0] ?? ''}`;
  return `lines ${shown.slice(0, -1).join(', ')} and ${shown.at(-1) ?? ''}`;
}

const MAX_FILE = 5 * 1024 * 1024;

function VotersForm({ vote, setOpen, refresh }: PartProps) {
  const [text, setText] = useState('');
  const [fileProblem, setFileProblem] = useState('');
  const read = votersIn(text);
  const form = useVoteForm(['voters'], async () => {
    if (read.unread.length > 0) {
      refuse([
        {
          field: 'body.voters',
          message: `There is no email address on ${lineWords(read.unread)}. Put them right or take them out.`,
        },
      ]);
    }
    if (read.voters.length === 0) {
      refuse([{ field: 'body.voters', message: voteMessages.noVoters }]);
    }
    let added = 0;
    for (let at = 0; at < read.voters.length; at += VOTE_LIMITS.addAtOnce) {
      const answer = await call(addVoters, {
        params: { voteId: vote.id },
        body: { voters: read.voters.slice(at, at + VOTE_LIMITS.addAtOnce) },
      });
      added += answer.added;
    }
    const already = read.voters.length - added;
    await refresh(
      `${countOf(added, 'voter')} added.${already > 0 ? ` ${countOf(already, 'was', 'were')} already on the register.` : ''}`,
    );
  });
  return (
    <FormFrame
      label="Add voters by email address"
      form={form}
      submit={read.voters.length > 1 ? `Add ${number(read.voters.length)} voters` : 'Add voters'}
      onCancel={() => {
        setOpen(null);
      }}
    >
      <FormField
        id={box('voters')}
        label="Email addresses"
        hint="One person on each line, with their name after a comma if you have it."
        error={form.errorFor(box('voters'))}
      >
        <Textarea
          rows={6}
          value={text}
          placeholder="sam@example.org, Sam Whitby"
          onChange={(event) => {
            setText(event.currentTarget.value);
          }}
        />
      </FormField>
      <FileDrop
        label="Or choose a CSV file"
        hint="It needs a column of email addresses. Columns with a name in their heading are kept, and any others are left out."
        accept=".csv,text/csv,text/plain"
        files={[]}
        error={fileProblem === '' ? undefined : fileProblem}
        onFilesChosen={([file]) => {
          if (file === undefined) return;
          if (file.size > MAX_FILE) {
            setFileProblem('That file is over 5 MB. Split it, or paste the addresses.');
            return;
          }
          fileWords(file).then(
            (contents) => {
              setFileProblem('');
              setText(contents);
            },
            () => {
              setFileProblem('We could not read that file. Try again, or paste the addresses.');
            },
          );
        }}
      />
      {read.voters.length > 0 && (
        <p role="status" className="text-body text-muted">
          {countOf(read.voters.length, 'person', 'people')} found
          {read.repeated > 0 && `, leaving out ${countOf(read.repeated, 'repeat')}`}.
        </p>
      )}
    </FormFrame>
  );
}

function CodesForm({ vote, setOpen, showSlips, refresh }: PartProps) {
  const [codes, setCodes] = useState('50');
  const [batch, setBatch] = useState('');
  const form = useVoteForm(['codes', 'batch'], async () => {
    const wanted = /^\d{1,3}$/.test(codes.trim()) ? Number(codes) : 0;
    if (wanted < 1 || wanted > VOTE_LIMITS.codesAtOnce) {
      refuse([
        {
          field: 'body.codes',
          message: `Enter a whole number from 1 to ${String(VOTE_LIMITS.codesAtOnce)}.`,
        },
      ]);
    }
    const made = await call(createVoteCodes, {
      params: { voteId: vote.id },
      body: { codes: wanted, batch },
    });
    showSlips({ codes: made.codes, batch: batch.trim() });
    await refresh(`${countOf(made.codes.length, 'code')} made.`);
  });
  return (
    <FormFrame
      label="Make printed codes"
      form={form}
      submit="Make the codes"
      onCancel={() => {
        setOpen(null);
      }}
    >
      <p className="max-w-prose text-body text-muted">
        Each code is one vote for whoever holds it, so hand out one to each person and keep the rest
        safe. The codes show once, for you to print or download, and nobody can see them again.
      </p>
      <FormField
        id={box('codes')}
        label="How many"
        hint={`Up to ${String(VOTE_LIMITS.codesAtOnce)} at a time.`}
        error={form.errorFor(box('codes'))}
      >
        <Input
          inputMode="numeric"
          className="w-24"
          value={codes}
          onChange={(event) => {
            setCodes(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id={box('batch')}
        label="Where they are going"
        optional
        hint="Such as an event or a library, so you can tell one pile from another."
        error={form.errorFor(box('batch'))}
        className="w-full max-w-md"
      >
        <Input
          value={batch}
          onChange={(event) => {
            setBatch(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormFrame>
  );
}

/** Links to send, those that failed, and a reminder: one line for each, with its button. */
function Emails({ vote, run, busy, canManage }: PartProps) {
  const { register, state } = vote;
  const send = (to: 'waiting' | 'not_voted', said: string) => () => {
    if (busy) return;
    run(call(sendVoteLinks, { params: { voteId: vote.id }, body: { to } }), said);
  };
  const joinable = state === 'upcoming' || state === 'open';
  const unsent = register.waiting + register.failed;
  return (
    <>
      {register.waiting > 0 && state === 'draft' && (
        <Notice tone="info" title={`${countOf(register.waiting, 'listed voter')} will need a link`}>
          Links can go out once the vote is set, because the email says when voting opens and
          closes.
        </Notice>
      )}
      {unsent > 0 && joinable && (
        <Notice
          tone="warning"
          title={
            register.failed > 0 && register.waiting === 0
              ? `${countOf(register.failed, 'link')} could not be delivered`
              : `${countOf(unsent, 'listed voter')} without a link`
          }
          action={
            canManage ? (
              <Button
                aria-disabled={busy || undefined}
                onClick={send('waiting', 'The voting links are on their way.')}
              >
                Email their links
              </Button>
            ) : undefined
          }
        >
          {register.failed > 0
            ? 'Check the addresses that failed, below, before you send again.'
            : 'Each person gets their own link by email. It works once.'}
        </Notice>
      )}
      {register.sending > 0 && joinable && (
        <p className="text-body text-muted">{countOf(register.sending, 'link')} on the way.</p>
      )}
      {state === 'open' && canManage && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            aria-disabled={busy || undefined}
            onClick={send(
              'not_voted',
              'Reminders are on their way to everybody who has not voted.',
            )}
          >
            Remind those who have not voted
          </Button>
          <span className="text-sm text-muted">
            {register.remindedAt === null
              ? 'Goes to people with an email address. You are not told who they are.'
              : `Last sent ${formatMoment(register.remindedAt, vote.timeZone)}.`}
          </span>
        </div>
      )}
    </>
  );
}

const linkWords = {
  none: { text: 'Not sent', tone: 'warning' },
  waiting: { text: 'On its way', tone: 'info' },
  sent: { text: 'Sent', tone: 'success' },
  failed: { text: 'Not delivered', tone: 'danger' },
} as const;

function voterColumns(vote: VoteDetail, remove: (voter: Voter) => void): readonly Column<Voter>[] {
  const started = vote.state !== 'draft' && vote.state !== 'upcoming';
  const who = (voter: Voter) =>
    voter.email ??
    (voter.route === 'code'
      ? `Printed code${voter.batch === '' ? '' : `, ${voter.batch}`}`
      : 'Details removed');
  return [
    {
      key: 'voter',
      header: 'Voter',
      rowHeader: true,
      cell: (voter) => (
        <span className="block max-w-96 min-w-36 wrap-anywhere whitespace-normal">
          <span className="break-words">{who(voter)}</span>
          {voter.name !== '' && (
            <span className="block text-sm font-normal text-muted">{voter.name}</span>
          )}
        </span>
      ),
    },
    { key: 'route', header: 'How they joined', cell: (voter) => voterRoutes[voter.route] },
    {
      key: 'link',
      header: 'Link',
      cell: (voter) =>
        voter.route === 'code' ? (
          <span className="text-muted">Printed</span>
        ) : (
          <Tag tone={linkWords[voter.link].tone}>{linkWords[voter.link].text}</Tag>
        ),
    },
    ...(vote.state === 'draft' ||
    vote.state === 'upcoming' ||
    vote.state === 'open' ||
    vote.state === 'cancelled'
      ? []
      : [
          {
            key: 'voted',
            header: 'Voted',
            cell: (voter: Voter) => (voter.voted === true ? 'Yes' : 'No'),
          },
        ]),
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      cell: (voter) =>
        started && voter.email === null && voter.name === '' ? null : (
          <Button
            onClick={() => {
              remove(voter);
            }}
          >
            {started ? 'Remove details' : 'Take off'}
            <span className="sr-only"> {who(voter)}</span>
          </Button>
        ),
    },
  ];
}

function VoterList({ vote, refresh, version }: PartProps) {
  const [query, setQuery] = useState<VoterQuery>({});
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  /** Changes what is asked for, and goes back to the first page. */
  const narrow = (change: Partial<VoterQuery>) => {
    setQuery((current) => ({ ...current, ...change, page: undefined }));
  };
  const load = useCallback(
    (asked: { query: VoterQuery; version: number }) =>
      call(listVoters, { params: { voteId: vote.id }, query: asked.query }),
    [vote.id],
  );
  const { state, retry } = useLoad(
    load,
    useMemo(() => ({ query, version }), [query, version]),
  );
  const remove = (voter: Voter) => {
    setProblem('');
    call(removeVoter, { params: { voteId: vote.id, voterId: voter.id } }).then(
      ({ removed }) =>
        refresh(removed === 'voter' ? 'They are off the register.' : 'Their details are deleted.'),
      () => {
        setProblem('That did not work, so nothing changed. Try again.');
      },
    );
  };
  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        className="flex flex-wrap items-end gap-x-4 gap-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          narrow({ q: typed.trim() === '' ? undefined : typed.trim() });
        }}
      >
        <FormField id="voters-q" label="Name or email address" className="w-60 min-w-0">
          <Input
            type="search"
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
            }}
          />
        </FormField>
        <Button type="submit">Search</Button>
        <FormField id="voters-route" label="How they joined" className="w-44">
          <Select
            value={query.route ?? ''}
            onChange={(event) => {
              const route = event.currentTarget.value;
              narrow({ route: route in voterRoutes ? (route as VoterRoute) : undefined });
            }}
          >
            <option value="">Any way</option>
            {(Object.keys(voterRoutes) as VoterRoute[]).map((route) => (
              <option key={route} value={route}>
                {voterRoutes[route]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="voters-link" label="Link" className="w-44">
          <Select
            value={query.link ?? ''}
            onChange={(event) => {
              const link = event.currentTarget.value;
              narrow({ link: link === 'waiting' || link === 'failed' ? link : undefined });
            }}
          >
            <option value="">Sent or not</option>
            <option value="waiting">Not sent yet</option>
            <option value="failed">Not delivered</option>
          </Select>
        </FormField>
      </form>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <WhenLoaded state={state} label="Loading the register" retry={retry}>
        {(list) =>
          list.voters.length === 0 ? (
            <EmptyState title="No voters match" headingLevel="h3">
              <p>Change the search or the filters.</p>
            </EmptyState>
          ) : (
            <>
              <p className="text-body text-muted">{countOf(list.matching, 'voter')}</p>
              <DataTable
                caption="Voters"
                captionHidden
                columns={voterColumns(vote, remove)}
                rows={list.voters}
                rowKey={(voter) => voter.id}
              />
              {list.pages > 1 && (
                <nav
                  aria-label="Pages of voters"
                  className="flex flex-wrap items-center gap-4 text-body"
                >
                  {list.page > 1 && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setQuery((current) => ({ ...current, page: String(list.page - 1) }));
                      }}
                    >
                      Previous page
                    </Button>
                  )}
                  <span className="text-muted">
                    Page {list.page} of {list.pages}
                  </span>
                  {list.page < list.pages && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setQuery((current) => ({ ...current, page: String(list.page + 1) }));
                      }}
                    >
                      Next page
                    </Button>
                  )}
                </nav>
              )}
            </>
          )
        }
      </WhenLoaded>
    </div>
  );
}

export function RegisterPanel(props: PartProps) {
  const { vote, open, setOpen, canManage } = props;
  const { register, state } = vote;
  const joinable = state === 'draft' || state === 'upcoming' || state === 'open';
  return (
    <Panel
      title="The register"
      actions={
        canManage && joinable && open !== 'voters' && open !== 'codes' ? (
          <span className="flex flex-wrap gap-2">
            <Button
              data-opens="voters"
              onClick={() => {
                setOpen('voters');
              }}
            >
              Add voters
            </Button>
            <Button
              data-opens="codes"
              onClick={() => {
                setOpen('codes');
              }}
            >
              Make printed codes
            </Button>
          </span>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        {open === 'voters' && <VotersForm {...props} />}
        {open === 'codes' && <CodesForm {...props} />}
        <SummaryList
          items={[
            { term: 'Listed by email', value: number(register.listed) },
            { term: 'Printed codes', value: number(register.codes) },
            {
              term: 'Signed up',
              value: vote.signUp ? number(register.signedUp) : 'Signing up is off',
            },
            ...(vote.signUp
              ? [
                  { term: 'Who may sign up', value: vote.eligibility },
                  {
                    term: 'Postcodes',
                    value:
                      vote.postcodeAreas.length === 0
                        ? 'Not asked for'
                        : vote.postcodeAreas.join(', '),
                  },
                ]
              : []),
          ]}
        />
        <Emails {...props} />
        {state === 'open' && (
          <p className="max-w-prose text-body text-muted">
            While voting is open, nobody can see who has voted. After it closes, the register shows
            who did, and never what they chose.
          </p>
        )}
        {canManage && register.voters > 0 && <VoterList {...props} />}
        {canManage && register.voters === 0 && !joinable && (
          <p className="text-body text-muted">
            The register has been deleted, {String(vote.keepVotersDays)} days after voting closed.
          </p>
        )}
      </div>
    </Panel>
  );
}
