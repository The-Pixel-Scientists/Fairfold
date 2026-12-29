// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adding an email that somebody sent straight to a member of the team to a
// conversation, or starting one from it (ADR 0110). It becomes a message
// from whoever the member says wrote it, which the people in the
// conversation can read, so the member sees that before it is added.

import { Link, RadioGroup, useLoad, useSubmit } from '@pixel-scientists/ui';
import {
  chosen,
  DropEmail,
  EmailDialog,
  EmailInBrief,
  useRequestKey,
} from '@pixel-scientists/ui/tool';
import type { EmailToRead } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';

import type {
  ConversationEmail,
  StaffConversationDetail,
  StaffConversationList,
} from '../../../contracts/index.ts';
import { conversationPath } from '../paths.ts';
import { addEmail, readEmail, startFromEmail } from './loaders.ts';
import { namesIn, personName, readersOf, recordWord } from './words.ts';

interface Where {
  readonly submissionId: string;
  readonly list: StaffConversationList;
  /** The conversation it is added to, or null to start one from it. */
  readonly detail: StaffConversationDetail | null;
}

/** Why it cannot be added here, or null when it can. */
function refusal(
  email: ConversationEmail,
  detail: StaffConversationDetail | null,
  submissionId: string,
): ReactNode {
  if (email.fromTeam && email.personId === null) {
    return 'Your team sent this email, so it cannot go in as a message from them. Write to them from the conversation instead, and it is kept here.';
  }
  if (detail !== null && email.alreadyIn === detail.id) {
    return 'This email is in this conversation already.';
  }
  if (detail === null && email.alreadyIn !== null) {
    return (
      <>
        This email is in a conversation already.{' '}
        <Link to={conversationPath(submissionId, email.alreadyIn)}>Open that conversation</Link>
      </>
    );
  }
  return null;
}

function AddOne({
  email,
  submissionId,
  list,
  detail,
  onAdded,
}: Where & {
  email: EmailToRead;
  onAdded: (detail: StaffConversationDetail) => void;
}) {
  const requestKey = useRequestKey();
  const load = useCallback((file: File) => readEmail(submissionId, file), [submissionId]);
  const loaded = useLoad(load, email.file);
  const read = loaded.state.status === 'ready' ? loaded.state.value : null;
  /** Who may have written it. */
  const people = detail === null ? list.people : readersOf(detail, list.people);
  const known = people.find(({ personId }) => personId === read?.personId)?.personId ?? null;
  const [who, setWho] = useState<string | null>(null);
  const [audience, setAudience] = useState('person');
  const [words, setWords] = useState('new');
  const form = useSubmit(['personId', 'words', 'with'], async () => {
    const personId = chosen('personId', who ?? known ?? '', 'Choose who wrote it.');
    const said = { personId, words: words === 'all' ? 'all' : 'new' } as const;
    if (detail === null) {
      const query = { ...said, with: audience === 'everyone' ? 'everyone' : 'person' } as const;
      onAdded(await startFromEmail(submissionId, email.file, query, requestKey(query)));
    } else {
      const place = { submissionId, conversationId: detail.id };
      onAdded(await addEmail(place, email.file, said, requestKey(said)));
    }
    email.next();
  });
  const what = detail === null ? 'Start a conversation from' : 'Add';
  const readers = detail === null ? 'They' : namesIn(people);
  return (
    <EmailDialog
      title={email.place === null ? `${what} this email` : `${what} email ${email.place}`}
      description={`It becomes a message from the person who wrote it. ${readers} can read it in the portal. Fairfold cannot check who really sent an email that is added by hand, so it shows that you added it.`}
      loaded={loaded}
      refused={read === null ? null : refusal(read, detail, submissionId)}
      submit={detail === null ? 'Start the conversation' : 'Add it'}
      form={form}
      onClose={email.next}
    >
      {({ alreadyIn, fromName, fromAddress, body, whole, ...brief }) => (
        <>
          <EmailInBrief
            email={{
              ...brief,
              body: words === 'all' ? (whole ?? body) : body,
              from: fromName === null ? fromAddress : `${fromName} <${fromAddress}>`,
            }}
          />
          {whole !== null && (
            <RadioGroup
              id="words"
              name="words"
              legend="How much of it?"
              error={form.errorFor('words')}
              value={words}
              onValueChange={setWords}
              options={[
                {
                  value: 'new',
                  label: 'Only what they wrote',
                  hint: 'It leaves out the earlier emails under it, which may not have been meant for everyone here.',
                },
                { value: 'all', label: 'The whole email' },
              ]}
            />
          )}
          {alreadyIn !== null && (
            <p className="text-body text-ink">
              <Link to={conversationPath(submissionId, alreadyIn)}>
                This email is in another conversation already.
              </Link>
            </p>
          )}
          <RadioGroup
            id="personId"
            name="personId"
            legend="Who wrote it?"
            {...(known === null && {
              hint: `Nobody here uses ${fromAddress}. Choose somebody only if you are sure it is from them.`,
            })}
            error={form.errorFor('personId')}
            value={who ?? known ?? ''}
            onValueChange={setWho}
            options={people.map(({ personId, name }) => ({
              value: personId,
              label: personName(name),
            }))}
          />
          {detail === null && (
            <RadioGroup
              id="with"
              name="with"
              legend="Who can read it?"
              error={form.errorFor('with')}
              value={audience}
              onValueChange={setAudience}
              options={[
                {
                  value: 'everyone',
                  label: `Everyone on the ${recordWord(list)}`,
                  hint: `${namesIn(list.people)}. Anyone who joins later can read it too.`,
                },
                {
                  value: 'person',
                  label: 'Only the person who wrote it',
                  hint: 'Nobody else on their side can see it.',
                },
              ]}
            />
          )}
        </>
      )}
    </EmailDialog>
  );
}

/** The way to add an email to a conversation, or to start one from it. */
export function AddEmail({
  onAdded,
  ...where
}: Where & { onAdded: (detail: StaffConversationDetail) => void }) {
  return (
    <DropEmail
      prompt={
        where.detail === null
          ? 'Drop the email to start a conversation from it'
          : 'Drop the email to add it to this conversation'
      }
    >
      {(email) => <AddOne key={email.key} email={email} onAdded={onAdded} {...where} />}
    </DropEmail>
  );
}
