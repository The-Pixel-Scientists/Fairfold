// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Adding a risk, changing what is written about it, judging it again, and
// closing it. How likely and how serious a risk is changes only by a review,
// so the register always says when it was judged and by whom.

import { call } from '@pixel-scientists/domain/api';
import { useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addMonths,
  closeRisk,
  createRisk,
  LEVELS,
  reviewRisk,
  riskBand,
  riskBandLabels,
  riskResponseLabels,
  riskResponses,
  updateRisk,
} from '../../contracts/index.ts';
import type {
  RegisterChoices,
  RegisterSettings,
  Risk,
  RiskResponse,
} from '../../contracts/index.ts';
import { refuse } from '../forms.ts';
import { FormDialog } from '../Page.tsx';
import { naming, topField } from '../problems.ts';
import { DayBox, namedOptions, orNull, PickBox, TextArea, TextBox, wordOptions } from './parts.tsx';

const FIELDS = [
  'title',
  'description',
  'category',
  'likelihood',
  'impact',
  'ownerId',
  'boardId',
  'response',
  'controls',
  'targetLikelihood',
  'targetImpact',
  'identifiedOn',
  'nextReviewOn',
];

const levels = (words: readonly string[]) =>
  LEVELS.map((level) => [String(level), `${String(level)}. ${words[level - 1] ?? ''}`] as const);

const level = (value: string): number | null => (value === '' ? null : Number(value));

/** What the two choices come to, said as they are made. */
function Score({
  likelihood,
  impact,
  settings,
}: {
  likelihood: string;
  impact: string;
  settings: RegisterSettings;
}) {
  const [a, b] = [level(likelihood), level(impact)];
  return (
    <p role="status" className="text-body text-muted">
      {a === null || b === null
        ? 'Choose both to see the score.'
        : `Score ${String(a * b)} of 25: ${riskBandLabels[riskBand(a * b, settings)].toLowerCase()}.`}
    </p>
  );
}

/** Adds a risk or, given one, changes what is written about it. */
export function RiskDialog({
  risk,
  settings,
  today,
  choices,
  onClose,
  onSaved,
}: {
  risk?: Risk;
  settings: RegisterSettings;
  today: string;
  choices: RegisterChoices;
  onClose: () => void;
  onSaved: (risk: Risk) => void;
}) {
  const [title, setTitle] = useState(risk?.title ?? '');
  const [description, setDescription] = useState(risk?.description ?? '');
  const [category, setCategory] = useState(risk?.category ?? '');
  const [likelihood, setLikelihood] = useState('');
  const [impact, setImpact] = useState('');
  const [ownerId, setOwnerId] = useState(risk?.owner?.id ?? '');
  const [boardId, setBoardId] = useState(risk?.board?.id ?? '');
  const [response, setResponse] = useState<RiskResponse>(risk?.response ?? 'reduce');
  const [controls, setControls] = useState(risk?.controls ?? '');
  const [targetLikelihood, setTargetLikelihood] = useState(String(risk?.targetLikelihood ?? ''));
  const [targetImpact, setTargetImpact] = useState(String(risk?.targetImpact ?? ''));
  const [identifiedOn, setIdentifiedOn] = useState(risk?.identifiedOn ?? today);
  const [nextReviewOn, setNextReviewOn] = useState(addMonths(today, settings.riskReviewMonths));

  const opened = useOpened(risk);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const [now, then] = [level(likelihood), level(impact)];
      refuse([
        ...(category === '' ? [{ field: 'category', message: 'Choose a category.' }] : []),
        ...(risk === undefined && now === null
          ? [{ field: 'likelihood', message: 'Choose how likely it is.' }]
          : []),
        ...(risk === undefined && then === null
          ? [{ field: 'impact', message: 'Choose how serious it would be.' }]
          : []),
        ...(identifiedOn === ''
          ? [{ field: 'identifiedOn', message: 'Enter the date it was identified.' }]
          : []),
      ]);
      const details = {
        title,
        description,
        category,
        ownerId: orNull(ownerId),
        boardId: orNull(boardId),
        response,
        controls,
        targetLikelihood: level(targetLikelihood),
        targetImpact: level(targetImpact),
        identifiedOn,
      };
      onSaved(
        risk === undefined
          ? await call(createRisk, {
              body: {
                ...details,
                likelihood: now ?? 1,
                impact: then ?? 1,
                nextReviewOn: orNull(nextReviewOn),
              },
            })
          : await opened((options) =>
              call(updateRisk, { params: { riskId: risk.id }, body: details }, options),
            ),
      );
    }),
  );
  const box = { form, optional: false };

  return (
    <FormDialog
      title={risk === undefined ? 'Add a risk' : 'Change this risk'}
      description={
        risk === undefined
          ? 'Say what could go wrong, how likely it is and what it would mean.'
          : 'To change how likely or serious it is, review it instead. That keeps the earlier judgement.'
      }
      submit={risk === undefined ? 'Add risk' : 'Save risk'}
      form={form}
      onClose={onClose}
    >
      <TextBox
        {...box}
        id="title"
        label="What could go wrong"
        hint="Such as Our largest donor stops giving. Leave out people's names."
        value={title}
        onChange={setTitle}
      />
      <TextArea
        {...box}
        id="description"
        label="Why, and what it would mean"
        optional
        value={description}
        onChange={setDescription}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          {...box}
          id="category"
          label="Category"
          none="Choose from the list"
          options={wordOptions(settings.riskCategories, risk?.category)}
          value={category}
          onChange={setCategory}
        />
        <DayBox
          {...box}
          id="identifiedOn"
          label="Identified on"
          value={identifiedOn}
          onChange={setIdentifiedOn}
        />
      </div>
      {risk === undefined && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <PickBox
              {...box}
              id="likelihood"
              label="How likely"
              none="Choose from the list"
              options={levels(settings.likelihoodWords)}
              value={likelihood}
              onChange={setLikelihood}
            />
            <PickBox
              {...box}
              id="impact"
              label="How serious"
              none="Choose from the list"
              options={levels(settings.impactWords)}
              value={impact}
              onChange={setImpact}
            />
          </div>
          <Score likelihood={likelihood} impact={impact} settings={settings} />
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          {...box}
          id="ownerId"
          label="Owner"
          hint="Who keeps an eye on it."
          none="Nobody yet"
          options={namedOptions(choices.people, risk?.owner)}
          value={ownerId}
          onChange={setOwnerId}
        />
        <PickBox
          {...box}
          id="boardId"
          label="Watched by"
          hint="The group that hears about it."
          none="No group"
          options={namedOptions(choices.boards, risk?.board)}
          value={boardId}
          onChange={setBoardId}
        />
      </div>
      <PickBox
        {...box}
        id="response"
        label="What you will do about it"
        options={riskResponses.map((value) => [value, riskResponseLabels[value]] as const)}
        value={response}
        onChange={(value) => {
          setResponse(value as RiskResponse);
        }}
      />
      <TextArea
        {...box}
        id="controls"
        label="What is in place already"
        optional
        hint="Such as three months of reserves, or two signatories on every payment."
        value={controls}
        onChange={setControls}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          {...box}
          id="targetLikelihood"
          label="Aim for: how likely"
          optional
          none="No aim set"
          options={levels(settings.likelihoodWords)}
          value={targetLikelihood}
          onChange={setTargetLikelihood}
        />
        <PickBox
          {...box}
          id="targetImpact"
          label="Aim for: how serious"
          optional
          none="No aim set"
          options={levels(settings.impactWords)}
          value={targetImpact}
          onChange={setTargetImpact}
        />
      </div>
      {risk === undefined && (
        <DayBox
          {...box}
          id="nextReviewOn"
          label="Look at it again on"
          value={nextReviewOn}
          onChange={setNextReviewOn}
        />
      )}
    </FormDialog>
  );
}

/** Judges a risk again. The earlier judgement stays in its history. */
export function ReviewDialog({
  risk,
  onClose,
  onSaved,
}: {
  risk: Risk;
  onClose: () => void;
  onSaved: (risk: Risk) => void;
}) {
  const { settings } = risk;
  const [likelihood, setLikelihood] = useState(String(risk.likelihood));
  const [impact, setImpact] = useState(String(risk.impact));
  const [note, setNote] = useState('');
  const [nextReviewOn, setNextReviewOn] = useState(
    addMonths(risk.today, settings.riskReviewMonths),
  );
  const opened = useOpened(risk);
  const form = useSubmit(
    ['likelihood', 'impact', 'note', 'nextReviewOn'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            reviewRisk,
            {
              params: { riskId: risk.id },
              body: {
                likelihood: Number(likelihood),
                impact: Number(impact),
                note,
                nextReviewOn: orNull(nextReviewOn),
              },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog
      title="Review this risk"
      description={`At the last review it scored ${String(risk.score)} of 25. If nothing has changed, save it as it is: the register then shows that someone looked.`}
      submit="Save review"
      form={form}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          form={form}
          id="likelihood"
          label="How likely"
          options={levels(settings.likelihoodWords)}
          value={likelihood}
          onChange={setLikelihood}
        />
        <PickBox
          form={form}
          id="impact"
          label="How serious"
          options={levels(settings.impactWords)}
          value={impact}
          onChange={setImpact}
        />
      </div>
      <Score likelihood={likelihood} impact={impact} settings={settings} />
      <TextArea
        form={form}
        id="note"
        label="What has changed"
        optional
        value={note}
        onChange={setNote}
      />
      <DayBox
        form={form}
        id="nextReviewOn"
        label="Look at it again on"
        value={nextReviewOn}
        onChange={setNextReviewOn}
      />
    </FormDialog>
  );
}

export function CloseRiskDialog({
  risk,
  onClose,
  onSaved,
}: {
  risk: Risk;
  onClose: () => void;
  onSaved: (risk: Risk) => void;
}) {
  const [reason, setReason] = useState('');
  const form = useSubmit(
    ['reason'],
    naming(topField, async () => {
      onSaved(await call(closeRisk, { params: { riskId: risk.id }, body: { reason } }));
    }),
  );
  return (
    <FormDialog
      title="Close this risk"
      description="A closed risk leaves the register's figures and keeps its history. You can open it again."
      submit="Close risk"
      form={form}
      onClose={onClose}
    >
      <TextArea
        form={form}
        id="reason"
        label="Why it is no longer a risk"
        value={reason}
        onChange={setReason}
      />
    </FormDialog>
  );
}
