// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import { FormField, Input, Textarea, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { createProposal, updateProposal } from '../contracts/index.ts';
import type { Proposal } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { SubjectsField } from './SubjectsField.tsx';

/**
 * Puts something to a group to decide between its meetings or, given one,
 * changes it (ADR 0091). Once somebody has answered, only the closing day
 * can change, so that nobody's answer is to words they never read.
 */
export function ProposalDialog({
  boardId,
  proposal,
  onClose,
  onSaved,
}: {
  boardId: string;
  proposal?: Proposal;
  onClose: () => void;
  onSaved: (saved: Proposal) => void;
}) {
  const [title, setTitle] = useState(proposal?.title ?? '');
  const [text, setText] = useState(proposal?.text ?? '');
  const [closesOn, setClosesOn] = useState(proposal?.closesOn ?? '');
  const [subjects, setSubjects] = useState<readonly FoundPerson[]>(
    (proposal?.subjects ?? []).map(({ id, name }) => ({ id, label: name ?? 'Organisation' })),
  );
  const fixed = proposal !== undefined && proposal.answered > 0;
  const opened = useOpened(proposal);
  const form = useSubmit(
    fixed ? ['closesOn'] : ['title', 'text', 'closesOn', 'subjectIds'],
    naming(topField, async () => {
      refuse(
        closesOn === '' ? [{ field: 'closesOn', message: 'Enter the day to answer by.' }] : [],
      );
      const wording = { title, text, closesOn, subjectIds: subjects.map(({ id }) => id) };
      onSaved(
        proposal === undefined
          ? await call(createProposal, { body: { boardId, ...wording } })
          : await opened((options) =>
              call(updateProposal, { params: { proposalId: proposal.id }, body: wording }, options),
            ),
      );
    }),
  );
  return (
    <FormDialog
      title={
        proposal === undefined
          ? 'Ask the group to decide'
          : fixed
            ? 'Change the closing day'
            : 'Change what you ask'
      }
      description={
        proposal === undefined
          ? 'Members who can open the trustees’ pages get an email with a link, and answer there. The email does not say what it is about.'
          : fixed
            ? 'Somebody has answered, so the wording stays as they read it. To change it, withdraw this and ask again.'
            : undefined
      }
      submit={proposal === undefined ? 'Ask the group' : 'Save'}
      form={form}
      onClose={onClose}
    >
      {!fixed && (
        <>
          <FormField
            id="title"
            label="What they are asked to decide"
            hint="In a few words, such as Renew the lease on the hall."
            error={form.errorFor('title')}
          >
            <Input
              value={title}
              onChange={(event) => {
                setTitle(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField
            id="text"
            label="What they need to know"
            hint="Say what you propose, why it cannot wait, and what happens if they do not agree."
            error={form.errorFor('text')}
          >
            <Textarea
              rows={8}
              value={text}
              onChange={(event) => {
                setText(event.currentTarget.value);
              }}
            />
          </FormField>
        </>
      )}
      <FormField
        id="closesOn"
        label="Answer by"
        hint="Members can answer, and change their answer, until the end of this day."
        error={form.errorFor('closesOn')}
      >
        <Input
          type="date"
          value={closesOn}
          onChange={(event) => {
            setClosesOn(event.currentTarget.value);
          }}
        />
      </FormField>
      {!fixed && (
        <SubjectsField
          legend="Who it is about"
          subjects={subjects}
          onChange={setSubjects}
          error={form.errorFor('subjectIds')}
        />
      )}
    </FormDialog>
  );
}
