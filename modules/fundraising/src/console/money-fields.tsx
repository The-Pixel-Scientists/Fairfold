// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The boxes most of Fundraising's forms share: a currency, a campaign and a
// fund, each left out where there is nothing to choose.

import { ChoiceField } from '@pixel-scientists/ui';
import type { FieldChoice, UseSubmit } from '@pixel-scientists/ui';

import type { Campaign, FundraisingChoices, Named } from '../contracts/index.ts';
import { personName } from './words.ts';

type Staff = NonNullable<Campaign['lead']>;

interface Props {
  form: Pick<UseSubmit, 'errorFor'>;
  choices: FundraisingChoices;
  value: string;
  onChange: (value: string) => void;
}

/** What is offered, with the one a record already has even once it is closed. */
const withCurrent = (offered: readonly FieldChoice[], current: Named | null): FieldChoice[] =>
  current === null || offered.some(({ value }) => value === current.id)
    ? Array.from(offered)
    : [...offered, { value: current.id, label: current.name }];

/** Nothing for an organisation with one currency. */
export function CurrencyField({ choices, ...field }: Props) {
  const currencies = choices.currencies.some((each) => each === field.value)
    ? choices.currencies
    : [...choices.currencies, field.value];
  if (currencies.length === 1) return null;
  return (
    <ChoiceField
      {...field}
      id="currency"
      label="Currency"
      options={currencies.map((currency) => ({ value: currency, label: currency }))}
    />
  );
}

/** A campaign or an appeal in the record's currency. */
export function CampaignField({
  choices,
  current,
  currency,
  hint,
  ...field
}: Props & { current: Named | null; currency: string; hint?: string }) {
  const options = withCurrent(
    choices.campaigns
      .filter((campaign) => campaign.currency === currency)
      .map(({ id, name, parentId }) => {
        const parent = choices.campaigns.find((each) => each.id === parentId);
        return { value: id, label: parent === undefined ? name : `${name} (${parent.name})` };
      }),
    current,
  );
  if (options.length === 0) return null;
  return (
    <ChoiceField
      {...field}
      id="campaignId"
      label="Campaign"
      optional
      {...(hint === undefined ? {} : { hint })}
      options={options}
      none="None"
    />
  );
}

/** Nothing while Fund Accounting is off and the record names no fund. */
export function FundField({
  choices,
  current,
  hint,
  ...field
}: Props & { current: Named | null; hint?: string }) {
  const options = withCurrent(
    choices.funds.map(({ id, name }) => ({ value: id, label: name })),
    current,
  );
  if (options.length === 0) return null;
  return (
    <ChoiceField
      {...field}
      id="fundId"
      label="Fund"
      optional
      {...(hint === undefined ? {} : { hint })}
      options={options}
      none="No fund chosen"
    />
  );
}

/** Null for a choice left at "None". */
export const chosen = (value: string): string | null => (value === '' ? null : value);

/** The people here who can look after a record, and the one who does even once they have left. */
export function staffOptions(choices: FundraisingChoices, current: Staff | null): FieldChoice[] {
  const { staff } = choices;
  const all =
    current === null || staff.some(({ membershipId }) => membershipId === current.membershipId)
      ? staff
      : [...staff, current];
  return all.map((each) => ({ value: each.membershipId, label: personName(each) }));
}
