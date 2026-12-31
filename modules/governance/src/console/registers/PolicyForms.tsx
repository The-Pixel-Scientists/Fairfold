// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adding a policy, changing how it is kept, and recording that its draft was
// approved. The words of a policy have a page of their own (DraftPage).

import { call } from '@pixel-scientists/domain/api';
import { Checkbox, useSubmit } from '@pixel-scientists/ui';
import { hasChanged, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { addMonths, approvePolicy, createPolicy, updatePolicy } from '../../contracts/index.ts';
import type { Named, Policy, RegisterChoices, RegisterSettings } from '../../contracts/index.ts';
import { refuse } from '../forms.ts';
import { FormDialog } from '../Page.tsx';
import { naming, topField } from '../problems.ts';
import { formatDay, parseWhole } from '../words.ts';
import { DayBox, namedOptions, orNull, PickBox, TextArea, TextBox, wordOptions } from './parts.tsx';

const FIELDS = [
  'title',
  'summary',
  'category',
  'ownerId',
  'boardId',
  'reviewMonths',
  'nextReviewOn',
  'staffRead',
  'trusteesRead',
];

/** Adds a policy or, given one, changes how it is kept. */
export function PolicyDialog({
  policy,
  settings,
  choices,
  onClose,
  onSaved,
}: {
  policy?: Policy;
  settings: RegisterSettings;
  choices: RegisterChoices;
  onClose: () => void;
  onSaved: (policy: Policy) => void;
}) {
  const [title, setTitle] = useState(policy?.title ?? '');
  const [summary, setSummary] = useState(policy?.summary ?? '');
  const [category, setCategory] = useState(policy?.category ?? '');
  const [ownerId, setOwnerId] = useState(policy?.owner?.id ?? '');
  const [boardId, setBoardId] = useState(policy?.board?.id ?? '');
  const [months, setMonths] = useState(String(policy?.reviewMonths ?? settings.policyReviewMonths));
  const [nextReviewOn, setNextReviewOn] = useState(policy?.nextReviewOn ?? '');
  const [staffRead, setStaffRead] = useState(policy?.staffRead ?? true);
  const [trusteesRead, setTrusteesRead] = useState(policy?.trusteesRead ?? false);

  const opened = useOpened(policy);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const parsed = parseWhole(months, 1, 60, 'Enter a whole number of months from 1 to 60.');
      refuse([
        ...(category === '' ? [{ field: 'category', message: 'Choose a category.' }] : []),
        ...('problem' in parsed ? [{ field: 'reviewMonths', message: parsed.problem }] : []),
      ]);
      const body = {
        title,
        summary,
        category,
        ownerId: orNull(ownerId),
        boardId: orNull(boardId),
        reviewMonths: 'value' in parsed ? parsed.value : 12,
        nextReviewOn: orNull(nextReviewOn),
        staffRead,
        trusteesRead,
      };
      onSaved(
        policy === undefined
          ? await call(createPolicy, { body })
          : await opened((options) =>
              call(updatePolicy, { params: { policyId: policy.id }, body }, options),
            ),
      );
    }),
  );

  return (
    <FormDialog
      title={policy === undefined ? 'Add a policy' : 'Change this policy'}
      description={
        policy === undefined
          ? 'Add the policy first. You then write or upload its first version, and record who approved it.'
          : 'This changes how the policy is kept. To change what it says, write a new version.'
      }
      submit={policy === undefined ? 'Add policy' : 'Save policy'}
      form={form}
      onClose={onClose}
    >
      <TextBox form={form} id="title" label="Title" value={title} onChange={setTitle} />
      <TextArea
        form={form}
        id="summary"
        label="What it covers"
        hint="A sentence or two, so people can tell whether it is the one they need."
        optional
        value={summary}
        onChange={setSummary}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          form={form}
          id="category"
          label="Category"
          none="Choose from the list"
          options={wordOptions(settings.policyCategories, policy?.category)}
          value={category}
          onChange={setCategory}
        />
        <PickBox
          form={form}
          id="ownerId"
          label="Owner"
          none="Nobody yet"
          options={namedOptions(choices.people, policy?.owner)}
          value={ownerId}
          onChange={setOwnerId}
        />
        <PickBox
          form={form}
          id="boardId"
          label="Approved by"
          none="No group"
          options={namedOptions(choices.boards, policy?.board)}
          value={boardId}
          onChange={setBoardId}
        />
        <TextBox
          form={form}
          id="reviewMonths"
          label="Months between reviews"
          value={months}
          onChange={setMonths}
        />
      </div>
      {policy !== undefined && (
        <DayBox
          form={form}
          id="nextReviewOn"
          label="Next review"
          hint="Approving a version sets this for you."
          optional
          value={nextReviewOn}
          onChange={setNextReviewOn}
        />
      )}
      <fieldset className="flex flex-col items-start gap-2">
        <legend className="text-body font-medium text-ink">Who is asked to read it</legend>
        <Checkbox
          id="staffRead"
          label="Everyone on the team"
          checked={staffRead}
          onCheckedChange={setStaffRead}
        />
        <Checkbox
          id="trusteesRead"
          label="Trustees and others who sit on a group, in the portal"
          checked={trusteesRead}
          onCheckedChange={setTrusteesRead}
        />
      </fieldset>
    </FormDialog>
  );
}

/** Records that the draft was approved. Nothing is approved by the page itself: people did that first. */
export function ApproveDialog({
  policy,
  decisions,
  onClose,
  onSaved,
  onChanged,
}: {
  policy: Policy;
  decisions: readonly (Named & { decidedOn: string })[];
  onClose: () => void;
  onSaved: (policy: Policy) => void;
  /** Somebody changed the draft while it was open, so nothing was approved. */
  onChanged: () => Promise<void>;
}) {
  const [approvedOn, setApprovedOn] = useState(policy.today);
  const [effectiveOn, setEffectiveOn] = useState(policy.today);
  const [decisionId, setDecisionId] = useState('');
  // The version this person has read (ADR 0089).
  const openedAt = policy.versions.find((version) => version.approvedOn === null)?.updatedAt;
  const form = useSubmit(
    ['decisionId', 'approvedOn', 'effectiveOn'],
    naming(topField, async () => {
      refuse([
        ...(approvedOn === ''
          ? [{ field: 'approvedOn', message: 'Enter the date it was approved.' }]
          : []),
        ...(effectiveOn === ''
          ? [{ field: 'effectiveOn', message: 'Enter the date it takes effect.' }]
          : []),
      ]);
      try {
        onSaved(
          await call(
            approvePolicy,
            {
              params: { policyId: policy.id },
              body: { approvedOn, effectiveOn, decisionId: orNull(decisionId) },
            },
            { openedAt },
          ),
        );
      } catch (error) {
        if (!hasChanged(error)) throw error;
        await onChanged();
      }
    }),
  );
  const asked = [
    ...(policy.staffRead ? ['the team'] : []),
    ...(policy.trusteesRead ? ['trustees'] : []),
  ].join(' and ');
  return (
    <FormDialog
      title={`Record the approval of version ${String(policy.draft ?? 1)}`}
      description={`Once recorded, this version cannot be changed. ${
        asked === '' ? '' : `It is then put in front of ${asked} to read. `
      }${
        effectiveOn === ''
          ? ''
          : `The next review will be ${formatDay(addMonths(effectiveOn, policy.reviewMonths))}.`
      }`}
      submit="Record approval"
      form={form}
      onClose={onClose}
    >
      {policy.board !== null && (
        <PickBox
          form={form}
          id="decisionId"
          label={`Decision by ${policy.board.name}`}
          hint={
            decisions.length === 0
              ? 'No decisions are recorded for this group yet. You can record the approval without one.'
              : 'The decision that approved it, if it is on the register.'
          }
          none="None named"
          options={decisions.map(
            ({ id, name, decidedOn }) => [id, `${formatDay(decidedOn)}: ${name}`] as const,
          )}
          value={decisionId}
          onChange={(id) => {
            setDecisionId(id);
            const decided = decisions.find((decision) => decision.id === id)?.decidedOn;
            if (decided !== undefined) setApprovedOn(decided);
          }}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <DayBox
          form={form}
          id="approvedOn"
          label="Approved on"
          value={approvedOn}
          onChange={setApprovedOn}
        />
        <DayBox
          form={form}
          id="effectiveOn"
          label="Takes effect on"
          value={effectiveOn}
          onChange={setEffectiveOn}
        />
      </div>
    </FormDialog>
  );
}
