// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import { FormField, Input, Select, Textarea, useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useId, useState } from 'react';

import {
  conflictRuleLabels,
  conflictRules,
  createBoard,
  suggestedBoardKinds,
  updateBoard,
} from '../contracts/index.ts';
import type { Board, ConflictRule } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { FormDialog } from './Page.tsx';
import { naming, topField } from './problems.ts';
import { parseWhole } from './words.ts';

const FIELDS = ['name', 'kind', 'parentId', 'quorum', 'conflictRule', 'description'];

/** Adds a group or, given one, changes it. */
export function BoardDialog({
  board,
  boards,
  onClose,
  onSaved,
}: {
  board?: Board;
  /** Every group, to choose the one this group reports to. */
  boards: readonly Board[];
  onClose: () => void;
  onSaved: (saved: Board) => void;
}) {
  const kindsId = useId();
  const [name, setName] = useState(board?.name ?? '');
  const [kind, setKind] = useState(board?.kind ?? suggestedBoardKinds[0]);
  const [parentId, setParentId] = useState(board?.parentId ?? '');
  const [conflictRule, setConflictRule] = useState<ConflictRule>(board?.conflictRule ?? 'warn');
  const [quorum, setQuorum] = useState(
    board?.quorum === undefined || board.quorum === null ? '' : String(board.quorum),
  );
  const [description, setDescription] = useState(board?.description ?? '');
  const parents = boards.filter(
    (other) => other.id !== board?.id && (other.archivedAt === null || other.id === parentId),
  );

  const opened = useOpened(board);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      let quorumValue: number | null = null;
      if (quorum.trim() !== '') {
        const parsed = parseWhole(
          quorum,
          1,
          500,
          'Enter a whole number from 1 to 500, or leave it empty.',
        );
        if ('problem' in parsed) problems.push({ field: 'quorum', message: parsed.problem });
        else quorumValue = parsed.value;
      }
      refuse(problems);
      const body = {
        name,
        kind,
        parentId: parentId === '' ? null : parentId,
        description,
        quorum: quorumValue,
        conflictRule,
      };
      onSaved(
        board === undefined
          ? await call(createBoard, { body })
          : await opened((options) =>
              call(updateBoard, { params: { boardId: board.id }, body }, options),
            ),
      );
    }),
  );

  return (
    <FormDialog
      title={board === undefined ? 'Add a board or group' : 'Change this group'}
      description="Any group that meets and decides: a board, a committee, a panel. Use your organisation's own words."
      submit={board === undefined ? 'Add group' : 'Save group'}
      form={form}
      onClose={onClose}
    >
      <FormField id="name" label="Name" error={form.errorFor('name')}>
        <Input
          value={name}
          onChange={(event) => {
            setName(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="kind"
        label="Kind of group"
        hint="Choose a suggestion or type your own, such as Advisory panel."
        error={form.errorFor('kind')}
      >
        <Input
          list={kindsId}
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value);
          }}
        />
      </FormField>
      <datalist id={kindsId}>
        {suggestedBoardKinds.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
      <FormField id="parentId" label="Reports to" optional error={form.errorFor('parentId')}>
        <Select
          value={parentId}
          onChange={(event) => {
            setParentId(event.currentTarget.value);
          }}
        >
          <option value="">No other group</option>
          {parents.map((other) => (
            <option key={other.id} value={other.id}>
              {other.name}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id="quorum"
        label="Quorum"
        optional
        hint="How many members must be present for a decision to count."
        error={form.errorFor('quorum')}
      >
        <Input
          inputMode="numeric"
          value={quorum}
          onChange={(event) => {
            setQuorum(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="conflictRule"
        label="When a member has declared an interest"
        hint="What happens when a member is recorded as voting on a decision about an organisation they declared an interest in."
        error={form.errorFor('conflictRule')}
      >
        <Select
          value={conflictRule}
          onChange={(event) => {
            const chosen = conflictRules.find((rule) => rule === event.currentTarget.value);
            if (chosen !== undefined) setConflictRule(chosen);
          }}
        >
          {conflictRules.map((rule) => (
            <option key={rule} value={rule}>
              {conflictRuleLabels[rule]}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        id="description"
        label="What it does"
        optional
        hint="Such as its remit or terms of reference. Leave out personal details."
        error={form.errorFor('description')}
      >
        <Textarea
          rows={4}
          value={description}
          onChange={(event) => {
            setDescription(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormDialog>
  );
}
