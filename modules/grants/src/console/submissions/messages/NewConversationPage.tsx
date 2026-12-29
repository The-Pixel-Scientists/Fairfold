// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  RadioGroup,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
} from '@pixel-scientists/ui';
import { useRequestKey } from '@pixel-scientists/ui/tool';
import { MAX_MESSAGE_SUBJECT_LENGTH } from '@pixel-scientists/domain/notes';
import { useEffect, useState } from 'react';

import type { StaffConversationList } from '../../../contracts/index.ts';
import { LinkButton, useParam } from '../../programme/Page.tsx';
import { conversationPath, conversationsPath } from '../paths.ts';
import { ConversationsFrame } from './ConversationsFrame.tsx';
import { loadConversations, startConversation } from './loaders.ts';
import { checkDraft, emptyDraft, MessageFields } from './MessageFields.tsx';
import { deliveryHint, namesIn, personName, recordWord } from './words.ts';

const EVERYONE = 'everyone';

function StartForm({ submissionId, list }: { submissionId: string; list: StaffConversationList }) {
  const { people } = list;
  const navigate = useNavigate();
  const requestKey = useRequestKey();
  const [subject, setSubject] = useState('');
  const [who, setWho] = useState(EVERYONE);
  const [draft, setDraft] = useState(emptyDraft);
  const [started, setStarted] = useState<string | null>(null);
  const readers = who === EVERYONE ? people : people.filter(({ personId }) => personId === who);
  const emailed = readers.some(({ hasEmail }) => hasEmail);

  const form = useSubmit(['subject', 'personId', 'body'], async () => {
    checkDraft(draft, subject);
    const body = {
      subject,
      personId: who === EVERYONE ? null : who,
      body: draft.body,
      wordsInEmail: draft.wordsInEmail,
    };
    const { id } = await startConversation(submissionId, body, requestKey(body));
    setStarted(id);
  });

  // Once it has gone there is nothing left to lose, so the guard is down before the page changes.
  useLeaveGuard(started === null && (subject !== '' || draft.body !== ''));
  useEffect(() => {
    if (started !== null) navigate(conversationPath(submissionId, started));
  }, [started, submissionId, navigate]);

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="subject"
        label="Subject"
        hint="They see this in the portal and as the subject of the email."
        error={form.errorFor('subject')}
      >
        <Input
          type="text"
          autoComplete="off"
          maxLength={MAX_MESSAGE_SUBJECT_LENGTH}
          value={subject}
          onChange={(event) => {
            setSubject(event.currentTarget.value);
          }}
        />
      </FormField>
      <RadioGroup
        id="personId"
        name="personId"
        legend="Who is it with?"
        error={form.errorFor('personId')}
        value={who}
        onValueChange={setWho}
        options={[
          {
            value: EVERYONE,
            label: `Everyone on the ${recordWord(list)}`,
            hint:
              people.length === 1
                ? `Only ${namesIn(people)} for now. Anyone who joins later can read it too.`
                : `${namesIn(people)}. Anyone who joins later can read it too.`,
          },
          ...people.map(({ personId, name }) => ({
            value: personId,
            label: `${personName(name)} only`,
            hint: 'Nobody else on their side can see it.',
          })),
        ]}
      />
      <MessageFields
        form={form}
        label="Message"
        hint={deliveryHint(readers, list.repliesByEmail)}
        rows={8}
        emailed={emailed}
        value={draft}
        onChange={setDraft}
      />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          {emailed ? 'Send by email' : 'Send'}
        </Button>
        <LinkButton to={conversationsPath(submissionId)} variant="quiet">
          Cancel
        </LinkButton>
      </div>
    </form>
  );
}

/** Starts a conversation with everyone on a submission or grant, or with one of them. */
export default function NewConversationPage() {
  const submissionId = useParam('submissionId');
  const loaded = useLoad(loadConversations, submissionId);
  return (
    <ConversationsFrame submissionId={submissionId} loaded={loaded} open="new">
      {(list) => <StartForm submissionId={submissionId} list={list} />}
    </ConversationsFrame>
  );
}
