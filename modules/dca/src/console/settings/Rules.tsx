// SPDX-License-Identifier: AGPL-3.0-or-later

import { Button, Checkbox, DataTable, FormDialog, Panel, useSubmit } from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useState } from 'react';

import { dcaMessages, MAX_RULES } from '../../contracts/index.ts';
import type { BuyingRule, DcaSettings } from '../../contracts/index.ts';
import { ConfirmButton } from '../ConfirmButton.tsx';
import { AmountField, amountOf, minorOf, refuse, TextField, wholeOf } from '../fields.tsx';
import { saveSettings } from '../loaders.ts';
import { money } from '../words.ts';
import type { SettingsPartProps } from './shared.ts';

function RuleDialog({
  settings,
  rule,
  currency,
  onClose,
  onSaved,
}: {
  settings: DcaSettings;
  rule: BuyingRule | null;
  currency: string;
  onClose: () => void;
  onSaved: (settings: DcaSettings) => void;
}) {
  const [from, setFrom] = useState<unknown>(amountOf(rule?.fromMinor, currency));
  const [quotes, setQuotes] = useState(String(rule?.quotes ?? 3));
  const [approval, setApproval] = useState(rule?.approval ?? true);
  const [note, setNote] = useState(rule?.note ?? '');
  const first = rule?.fromMinor === 0;
  const form = useSubmit(['fromMinor', 'quotes', 'note'], async () => {
    const others = settings.buyingRules.filter((each) => each !== rule);
    const fromMinor = minorOf(from) ?? refuse('fromMinor', dcaMessages.ruleFrom);
    // Two rules cannot start at the same amount, and the form knows which box says so.
    if (others.some((each) => each.fromMinor === fromMinor)) {
      refuse('fromMinor', 'Another rule starts at this amount. Enter a different one.');
    }
    const saved: BuyingRule = {
      fromMinor,
      quotes:
        wholeOf('quotes', quotes, dcaMessages.ruleQuotes) ??
        refuse('quotes', dcaMessages.ruleQuotes),
      approval,
      note,
    };
    onSaved(
      await saveSettings({
        ...settings,
        buyingRules: [...others, saved].toSorted((a, b) => a.fromMinor - b.fromMinor),
      }),
    );
  });
  return (
    <FormDialog
      title={rule === null ? 'Add a buying rule' : 'Change a buying rule'}
      submit={rule === null ? 'Add rule' : 'Save rule'}
      form={form}
      onClose={onClose}
    >
      {first ? (
        <p className="text-body text-ink">
          The first rule covers everything below the next one, so it starts at nothing.
        </p>
      ) : (
        <AmountField
          form={form}
          id="fromMinor"
          label="From this amount"
          hint="It holds until the next rule starts."
          value={from}
          onChange={setFrom}
          currency={currency}
        />
      )}
      <TextField
        form={form}
        id="quotes"
        label="Quotes needed"
        numeric
        className="max-w-24"
        value={quotes}
        onChange={setQuotes}
      />
      <div>
        <Checkbox
          id="approval"
          label="Someone other than whoever asks approves the supplier"
          checked={approval}
          onCheckedChange={setApproval}
        />
      </div>
      <TextField
        form={form}
        id="note"
        label="What else you expect"
        optional
        hint="Shown to whoever is buying."
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** How many quotes each amount needs, and whether someone else approves. */
export function Rules({
  settings,
  canManage,
  action,
  onSaved,
  currency,
}: SettingsPartProps & { currency: string }) {
  const [open, setOpen] = useState<BuyingRule | 'new' | null>(null);
  const rules = settings.buyingRules;
  const worth = (rule: BuyingRule): string => {
    const next = rules[rules.indexOf(rule) + 1];
    if (next === undefined) return `${money(rule.fromMinor, currency)} or more`;
    return rule.fromMinor === 0
      ? `Below ${money(next.fromMinor, currency)}`
      : `${money(rule.fromMinor, currency)} up to ${money(next.fromMinor, currency)}`;
  };
  const columns: readonly Column<BuyingRule>[] = [
    {
      key: 'worth',
      header: 'Worth',
      rowHeader: true,
      cell: (rule) => (
        <span className="block min-w-48 whitespace-normal">
          {worth(rule)}
          {rule.note !== '' && (
            <span className="block text-sm font-normal text-muted">{rule.note}</span>
          )}
        </span>
      ),
    },
    { key: 'quotes', header: 'Quotes', align: 'end', cell: (rule) => rule.quotes },
    {
      key: 'approval',
      header: 'Approval',
      cell: (rule) => (rule.approval ? 'By someone else' : 'Not needed'),
    },
    ...(canManage
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (rule: BuyingRule) => (
              <span className="flex flex-wrap gap-1">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen(rule);
                  }}
                >
                  Change<span className="sr-only"> the rule for {worth(rule)}</span>
                </Button>
                {rule.fromMinor > 0 && (
                  <ConfirmButton
                    label="Take out"
                    about={`the rule for ${worth(rule)}`}
                    title="Take out this rule?"
                    detail="The rule below it then covers these amounts too."
                    submit="Take out rule"
                    action={() =>
                      saveSettings({
                        ...settings,
                        buyingRules: rules.filter((each) => each !== rule),
                      })
                    }
                    onDone={(saved) => {
                      onSaved(saved);
                      action.say('Buying rules saved.');
                    }}
                  />
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Buying rules"
      actions={
        canManage &&
        rules.length < MAX_RULES && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a rule
          </Button>
        )
      }
    >
      <p className="text-body text-muted">
        A purchase that falls short of a rule is never stopped. Whoever asks says why, the approver
        sees it, and both stay on the record. Amounts in other currencies are compared at your
        latest rates.
      </p>
      <DataTable
        caption="What each amount needs"
        captionHidden
        columns={columns}
        rows={rules}
        rowKey={(rule) => String(rule.fromMinor)}
      />
      {open !== null && (
        <RuleDialog
          settings={settings}
          rule={open === 'new' ? null : open}
          currency={currency}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved);
            action.say('Buying rules saved.');
          }}
        />
      )}
    </Panel>
  );
}
