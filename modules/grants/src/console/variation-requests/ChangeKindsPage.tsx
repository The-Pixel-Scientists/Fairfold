// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the organisation calls each kind of change to a grant, and which it
// uses (ADR 0097): `/change-kinds`. What each kind does is fixed, and said
// beside it, so renaming one never changes what agreeing to it does.

import {
  Button,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  useAnnounce,
  useLeaveGuard,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { naming, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { changeKindsInputSchema } from '../../contracts/index.ts';
import type { ChangeKind, SavedChangeKinds, VariationRequestKind } from '../../contracts/index.ts';
import { ManagePage } from '../programme/Page.tsx';
import { refuseUnless } from '../programme/problems.ts';
import { loadChangeKinds, saveChangeKinds } from './loaders.ts';

const TITLE = 'Kinds of change';

const does: Readonly<Record<VariationRequestKind, string>> = {
  report: 'Moves the due date of one progress report.',
  time: 'Asks for a new end date, which somebody else approves.',
  budget: 'Moves money from one budget line to another. The award stays the same.',
  amount: 'Asks for a new award, which somebody else approves.',
  other: 'Changes nothing by itself. Your team writes down what was asked for.',
};

const BOXES = ['label', 'about'] as const;

const boxOf = (index: number, box: (typeof BOXES)[number]) => `kind-${String(index)}-${box}`;

/** `body.kinds.2.label` is the name box of the third kind. */
const boxFor = (field: string): string => {
  const [, index = '0', box = 'label'] = /^(?:body\.)?kinds\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return boxOf(Number(index), box === 'about' ? 'about' : 'label');
};

const rank = (field: string): number => {
  const [, index = '0', box = ''] = /kinds\.(\d+)\.?(\w+)?/.exec(field) ?? [];
  return Number(index) * 2 + (box === 'about' ? 1 : 0);
};

function KindsForm({ initial }: { initial: SavedChangeKinds }) {
  const opened = useOpened(initial);
  const announce = useAnnounce();
  const [saved, setSaved] = useState(initial.kinds);
  const [kinds, setKinds] = useState(initial.kinds);
  useLeaveGuard(JSON.stringify(kinds) !== JSON.stringify(saved));
  const form = useSubmit(
    kinds.flatMap((_, index) => BOXES.map((box) => boxOf(index, box))),
    naming(boxFor, async () => {
      refuseUnless(changeKindsInputSchema, { kinds }, [], rank);
      const next = await opened((options) => saveChangeKinds({ kinds }, options));
      setKinds(next.kinds);
      setSaved(next.kinds);
      announce('Kinds of change saved');
    }),
  );
  const edit = (index: number, part: Partial<ChangeKind>) => {
    setKinds((now) => now.map((kind, place) => (place === index ? { ...kind, ...part } : kind)));
  };
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {kinds.map(({ kind, label, about, used }, index) => (
        <Panel key={kind} title={saved[index]?.label ?? label}>
          <div className="flex flex-col gap-4">
            <p className="text-body text-muted">{does[kind]}</p>
            <Checkbox
              label="We use this"
              checked={used}
              onCheckedChange={(on) => {
                edit(index, { used: on });
              }}
            />
            <FormField
              id={boxOf(index, 'label')}
              label="Name"
              error={form.errorFor(boxOf(index, 'label'))}
            >
              <Input
                value={label}
                onChange={(event) => {
                  edit(index, { label: event.currentTarget.value });
                }}
              />
            </FormField>
            <FormField
              id={boxOf(index, 'about')}
              label="What it is for"
              hint="One line, shown under the name to your team and to grantees."
              optional
              error={form.errorFor(boxOf(index, 'about'))}
            >
              <Input
                value={about}
                onChange={(event) => {
                  edit(index, { about: event.currentTarget.value });
                }}
              />
            </FormField>
          </div>
        </Panel>
      ))}
      <div>
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the kinds of change
        </Button>
      </div>
    </form>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadChangeKinds);
  return (
    <WhenLoaded state={state} label="Loading the kinds of change" retry={retry}>
      {(kinds) => <KindsForm initial={kinds} />}
    </WhenLoaded>
  );
}

export default function ChangeKindsPage() {
  return (
    <ManagePage title={TITLE}>
      <PageHeader
        title={TITLE}
        description="What a grantee can ask to change, in your own words. Switch off any you do not take. One already asked for can still be decided."
      />
      <Loaded />
    </ManagePage>
  );
}
