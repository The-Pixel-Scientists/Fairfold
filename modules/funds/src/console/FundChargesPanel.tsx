// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ChoiceField,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  Link,
  Panel,
  refuse,
  useCan,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Action, Column } from '@pixel-scientists/ui';
import { orReadAgain, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { fundsMessages } from '../contracts/index.ts';
import type { Fund, FundCharge, FundCharges } from '../contracts/index.ts';
import { endFundCharge, loadFundCharges, startFundCharge } from './loaders.ts';
import { None } from './parts.tsx';
import { CHARGES_PATH } from './paths.ts';
import { again, useKept } from './useKept.ts';
import { daysWords, formatDate, ruleWords } from './words.ts';

/** Puts a fund under one of the organisation's charges, from a day. */
function StartDialog({
  fund,
  rules,
  onClose,
  onSaved,
}: {
  fund: Fund;
  rules: FundCharges['rules'];
  onClose: () => void;
  onSaved: (charges: FundCharges) => void;
}) {
  const [ruleId, setRuleId] = useState(rules.length === 1 ? (rules[0]?.id ?? '') : '');
  const [startsOn, setStartsOn] = useState<string | null>(null);
  const rule = rules.find(({ id }) => id === ruleId);
  const form = useSubmit(['ruleId', 'startsOn'], async () => {
    if (rule === undefined) refuse('ruleId', fundsMessages.chargeRule);
    onSaved(
      await startFundCharge(fund.id, {
        ruleId: rule.id,
        startsOn: startsOn ?? refuse('startsOn', fundsMessages.chargeStart),
      }),
    );
  });
  return (
    <FormDialog
      title={`Put a charge on ${fund.name}`}
      description="Fairfold works out what is due after the last day of each one. Nothing is taken until someone has checked it."
      submit="Put it on this fund"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="ruleId"
        label="Charge"
        hint={rule === undefined ? undefined : `${ruleWords(rule)}.`}
        none="Choose one"
        value={ruleId}
        onChange={setRuleId}
        options={rules.map(({ id, name }) => ({ value: id, label: name }))}
      />
      <DateField
        form={form}
        id="startsOn"
        label="First day it is for"
        hint="From the 1st to the 28th of a month, so that each one starts on the same day. If the day has passed, those already over are due straight away."
        value={startsOn}
        onChange={setStartsOn}
      />
    </FormDialog>
  );
}

/** Chooses the last day a fund is charged for. */
function EndDialog({
  fund,
  charge,
  onClose,
  onSaved,
}: {
  fund: Fund;
  charge: FundCharge;
  onClose: () => void;
  onSaved: (charges: FundCharges) => void;
}) {
  const [endsOn, setEndsOn] = useState(charge.endsOn ?? '');
  const opened = useOpened(charge);
  const form = useSubmit(['endsOn'], async () => {
    if (endsOn === '') refuse('endsOn', fundsMessages.chargeEnds);
    onSaved(await opened((options) => endFundCharge(fund.id, charge.id, { endsOn }, options)));
  });
  return (
    <FormDialog
      title={`End ${charge.rule.name} on ${fund.name}`}
      description="Charges for days up to the last one still fall due. Those already taken stay."
      submit="End charge"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="endsOn"
        label="Last day it is for"
        none="Choose a day"
        value={endsOn}
        onChange={setEndsOn}
        options={charge.ends.map((day) => ({
          value: day,
          label:
            day < charge.startsOn
              ? `${formatDate(day)}, before it starts, so nothing is charged`
              : formatDate(day),
        }))}
      />
    </FormDialog>
  );
}

const readCharges = again(loadFundCharges);

/** The charges a fund is under, and how each is worked out. */
export function FundChargesPanel({
  fund,
  action,
  readAgain,
}: {
  fund: Fund;
  action: Action;
  /** Counts the changes to what was charged, which change what comes next and when a charge can end. */
  readAgain: number;
}) {
  const canManage = useCan('funds.funds.manage') && fund.closedAt === null;
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState<FundCharge | null>(null);
  const { state, retry, keep } = useKept(readCharges, `${fund.id}/${String(readAgain)}`);
  const changed = (charges: FundCharges, words: string) => {
    keep(charges);
    action.say(words);
  };
  const letGoOn = (charge: FundCharge) =>
    orReadAgain(
      endFundCharge(fund.id, charge.id, { endsOn: null }, { openedAt: charge.updatedAt }),
      async () => {
        keep(await loadFundCharges(fund.id));
      },
    );
  const columns: readonly Column<FundCharge>[] = [
    {
      key: 'name',
      header: 'Charge',
      rowHeader: true,
      cell: ({ rule }) => (
        <span className="block min-w-64 whitespace-normal wrap-anywhere">
          {rule.name}
          <span className="block text-sm font-normal text-muted">{ruleWords(rule)}</span>
        </span>
      ),
    },
    { key: 'starts', header: 'Started', cell: ({ startsOn }) => formatDate(startsOn) },
    {
      key: 'next',
      header: 'Next one is for',
      cell: ({ next }) => (next === null ? <None words="No more" /> : daysWords(next)),
    },
    {
      key: 'ends',
      header: 'Last day',
      cell: ({ endsOn }) => (endsOn === null ? 'Goes on' : formatDate(endsOn)),
    },
    ...(canManage
      ? [
          {
            key: 'end',
            header: 'Change',
            cell: (charge: FundCharge) => (
              <span className="flex flex-wrap gap-2">
                {charge.ends.length > 0 && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setEnding(charge);
                    }}
                  >
                    {charge.endsOn === null ? 'End it' : 'Change the last day'}
                    <span className="sr-only">: {charge.rule.name}</span>
                  </Button>
                )}
                {charge.endsOn !== null && (
                  <ConfirmButton
                    label="Let it go on"
                    about={charge.rule.name}
                    title={`Let ${charge.rule.name} go on?`}
                    detail={`It no longer ends on ${formatDate(charge.endsOn)}. Those that are over since then fall due.`}
                    submit="Let it go on"
                    tone="primary"
                    variant="quiet"
                    action={() => letGoOn(charge)}
                    onDone={(charges) => {
                      changed(charges, `${charge.rule.name} goes on.`);
                    }}
                  />
                )}
                {charge.ends.length === 0 && charge.endsOn === null && (
                  <None words="Nothing to change" />
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  const found = state.status === 'ready' ? state.value : null;
  return (
    <Panel
      title="Charges on this fund"
      actions={
        canManage &&
        found !== null &&
        found.rules.length > 0 && (
          <Button
            onClick={() => {
              setStarting(true);
            }}
          >
            Put a charge on this fund
          </Button>
        )
      }
    >
      <WhenLoaded state={state} label="Loading the charges on this fund" retry={retry}>
        {({ charges, rules }) => (
          <>
            {fund.left === null && charges.some(({ rule }) => rule.basis === 'held') && (
              <p className="text-body text-ink">
                A share of what is in the fund cannot be worked out yet. Add a balance from your
                accounts first.
              </p>
            )}
            <DataTable
              caption="Charges on this fund and how each is worked out"
              captionHidden
              columns={columns}
              rows={charges}
              rowKey={(charge) => charge.id}
              empty={
                <p className="text-body text-muted">
                  This fund is not charged for being looked after.
                </p>
              }
            />
            {canManage && rules.length === 0 && (
              <p className="text-body text-muted">
                There is no {charges.length === 0 ? '' : 'other '}charge in this fund's currency to
                put on it. <Link to={CHARGES_PATH}>Add a charge</Link>
              </p>
            )}
          </>
        )}
      </WhenLoaded>
      {starting && found !== null && (
        <StartDialog
          fund={fund}
          rules={found.rules}
          onClose={() => {
            setStarting(false);
          }}
          onSaved={(charges) => {
            setStarting(false);
            changed(charges, 'Charge put on this fund.');
          }}
        />
      )}
      {ending !== null && (
        <EndDialog
          fund={fund}
          charge={ending}
          onClose={() => {
            setEnding(null);
          }}
          onSaved={(charges) => {
            const { name } = ending.rule;
            setEnding(null);
            changed(charges, `Last day for ${name} saved.`);
          }}
        />
      )}
    </Panel>
  );
}
