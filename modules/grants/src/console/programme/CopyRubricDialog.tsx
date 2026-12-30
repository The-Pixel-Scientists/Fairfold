// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Dialog,
  EmptyState,
  FormField,
  Select,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { listRubrics } from '../../contracts/index.ts';
import type { UsedRubric } from '../../contracts/index.ts';

const loadRubrics = () => call(listRubrics, {});

const countOf = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

function Choice({
  rubrics,
  more,
  replaces,
  onUse,
  onClose,
}: {
  rubrics: readonly UsedRubric[];
  /** Whether there are older rubrics than those listed. */
  more: boolean;
  replaces: boolean;
  onUse: (rubric: UsedRubric) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(rubrics[0]?.stage.id ?? '');
  const rubric = rubrics.find(({ stage }) => stage.id === chosen);
  // Grouped by programme, in the order the programmes' newest rounds come.
  const programmes = [...new Map(rubrics.map(({ programme }) => [programme.id, programme.title]))];
  if (rubric === undefined) {
    return (
      <>
        <EmptyState title="No other rubrics yet" headingLevel="h3">
          <p>Once another stage has a rubric, you can start from it here.</p>
        </EmptyState>
        <div className="flex justify-end">
          <Button data-autofocus onClick={onClose}>
            Close
          </Button>
        </div>
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <FormField
        label="Rubric to start from"
        hint={
          more
            ? `The latest ${String(rubrics.length)} are listed. For an older one, open its round and copy it by hand.`
            : undefined
        }
      >
        <Select
          data-autofocus
          value={chosen}
          onChange={(event) => {
            setChosen(event.currentTarget.value);
          }}
        >
          {programmes.map(([id, title]) => (
            <optgroup key={id} label={title}>
              {rubrics
                .filter(({ programme }) => programme.id === id)
                .map(({ stage, round, criteria }) => (
                  <option key={stage.id} value={stage.id}>
                    {round.title}, {stage.name} ({countOf(criteria.length, 'criterion', 'criteria')}
                    )
                  </option>
                ))}
            </optgroup>
          ))}
        </Select>
      </FormField>
      <div aria-live="polite">
        <p className="pb-2 text-body text-ink">
          <span className="font-medium">{rubric.stage.name}</span> in {rubric.round.title},{' '}
          {rubric.programme.title}
        </p>
        <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {rubric.criteria.map((criterion) => (
            <li
              key={criterion.id}
              className="flex flex-wrap justify-between gap-x-4 py-2 text-body"
            >
              <span className="font-medium text-ink">{criterion.label}</span>
              <span className="text-muted tabular-nums">
                Weight {criterion.weight}, scored {criterion.scaleMin} to {criterion.scaleMax}
                {criterion.scoreWords === undefined ? '' : ', with descriptions'}
              </span>
            </li>
          ))}
        </ul>
        {rubric.questions.length > 0 && (
          <p className="pt-2 text-sm text-muted">
            It also has {countOf(rubric.questions.length, 'question', 'questions')} answered in
            words.
          </p>
        )}
      </div>
      <p className="text-sm text-muted">
        {replaces
          ? 'This takes the place of the criteria and questions on this page. Nothing is saved until you press Save rubric.'
          : 'You can change anything before you press Save rubric. The two stay separate afterwards: a change to one never touches the other.'}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          onClick={() => {
            onUse(rubric);
          }}
        >
          Use this rubric
        </Button>
      </div>
    </div>
  );
}

function Rubrics({
  stageId,
  ...choice
}: { stageId: string } & Omit<Parameters<typeof Choice>[0], 'rubrics' | 'more'>) {
  const { state, retry } = useLoad(loadRubrics);
  return (
    <WhenLoaded state={state} label="Loading rubrics" retry={retry}>
      {({ rubrics, more }) => (
        <Choice
          rubrics={rubrics.filter(({ stage }) => stage.id !== stageId)}
          more={more}
          {...choice}
        />
      )}
    </WhenLoaded>
  );
}

export interface CopyRubricDialogProps {
  open: boolean;
  /** The stage being edited, which is left off the list. */
  stageId: string;
  /** Whether the page already has criteria or questions, which the copy would replace. */
  replaces: boolean;
  onUse: (rubric: UsedRubric) => void;
  onClose: () => void;
}

/** Starts a stage's rubric from one another stage uses, in this round or any other. */
export function CopyRubricDialog({ open, onClose, ...rest }: CopyRubricDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Start from another rubric"
      description="Copies the criteria, weights, scales and what each score means."
    >
      {open && <Rubrics onClose={onClose} {...rest} />}
    </Dialog>
  );
}
