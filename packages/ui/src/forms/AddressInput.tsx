// SPDX-License-Identifier: AGPL-3.0-or-later

import { countryChoices, homeCountry } from '@pixel-scientists/domain/platform';
import { useMemo, type ReactNode } from 'react';

import { FieldGroup } from '../FieldGroup.tsx';
import { FormField, Input, Select } from '../FormField.tsx';

const PARTS = ['line1', 'line2', 'town', 'county', 'postcode'] as const;
type Part = (typeof PARTS)[number];
type Address = Record<Part, string>;
type AnyAddress = Address & { country: string };

export interface AddressInputProps {
  /** The question, which names the group. */
  legend: ReactNode;
  /** The id of the first line; the other boxes add `-line2`, `-town`, `-county` and `-postcode`. */
  id: string;
  hint?: ReactNode;
  /** A problem with the address as a whole. */
  error?: ReactNode;
  /** A problem with one box. */
  partErrors?: Readonly<Partial<Record<Part | 'country', string>>>;
  /**
   * An address in any country (#340): a country list after the postcode,
   * the UK first, and the postcode optional outside the UK. Otherwise a UK
   * address, as before.
   */
  anyCountry?: boolean;
  /** The address, or null when nothing is entered. */
  value: unknown;
  onChange: (answer: Partial<AnyAddress> | null) => void;
}

const BOXES: readonly {
  part: Part;
  label: string;
  optional: boolean;
  autoComplete: string;
  width: string;
}[] = [
  {
    part: 'line1',
    label: 'Address line 1',
    optional: false,
    autoComplete: 'address-line1',
    width: '',
  },
  {
    part: 'line2',
    label: 'Address line 2',
    optional: true,
    autoComplete: 'address-line2',
    width: '',
  },
  {
    part: 'town',
    label: 'Town or city',
    optional: false,
    autoComplete: 'address-level2',
    width: 'max-w-xs',
  },
  {
    part: 'county',
    label: 'County',
    optional: true,
    autoComplete: 'address-level1',
    width: 'max-w-xs',
  },
  {
    part: 'postcode',
    label: 'Postcode',
    optional: false,
    autoComplete: 'postal-code',
    width: 'max-w-40',
  },
];

function partsOf(answer: unknown): AnyAddress {
  const given =
    typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {};
  const text = (part: Part | 'country') => (typeof given[part] === 'string' ? given[part] : '');
  // An answer that names no country was given where only a UK address was asked for.
  const unnamed = PARTS.some((part) => text(part) !== '') ? 'GB' : homeCountry();
  return {
    line1: text('line1'),
    line2: text('line2'),
    town: text('town'),
    county: text('county'),
    postcode: text('postcode'),
    country: text('country') === '' ? unnamed : text('country'),
  };
}

/**
 * Nothing when every box is empty; otherwise the address, leaving out the
 * optional boxes that are empty, and with its country when any is asked.
 */
function addressAnswer(address: AnyAddress, anyCountry: boolean): Partial<AnyAddress> | null {
  if (PARTS.every((part) => address[part] === '')) return null;
  const { line2, county, country, ...required } = address;
  return {
    ...required,
    ...(line2 === '' ? {} : { line2 }),
    ...(county === '' ? {} : { county }),
    ...(anyCountry ? { country } : {}),
  };
}

/** Outside the UK the county box takes a state or region, and the postcode may be left empty. */
function boxFor(box: (typeof BOXES)[number], abroad: boolean): (typeof BOXES)[number] {
  if (!abroad) return box;
  if (box.part === 'county') return { ...box, label: 'County, state or region' };
  if (box.part === 'postcode') return { ...box, label: 'Postcode or ZIP code', optional: true };
  return box;
}

/** An address as a labelled group of boxes, with the browser's autofill hints. */
export function AddressInput({
  legend,
  id,
  hint,
  error,
  partErrors = {},
  anyCountry = false,
  value,
  onChange,
}: AddressInputProps) {
  const address = partsOf(value);
  const partId = (part: Part | 'country') => (part === 'line1' ? id : `${id}-${part}`);
  const abroad = anyCountry && address.country !== 'GB';
  const countries = useMemo(() => countryChoices(address.country), [address.country]);
  const change = (next: AnyAddress) => {
    onChange(addressAnswer(next, anyCountry));
  };

  return (
    <FieldGroup legend={legend} id={`${id}-address`} hint={hint} error={error}>
      <div className="flex flex-col gap-3">
        {BOXES.map((box) => {
          const { part, label, optional, autoComplete, width } = boxFor(box, abroad);
          return (
            <FormField
              key={part}
              id={partId(part)}
              label={label}
              optional={optional}
              error={partErrors[part]}
            >
              <Input
                value={address[part]}
                autoComplete={autoComplete}
                className={width}
                onChange={(event) => {
                  change({ ...address, [part]: event.currentTarget.value });
                }}
              />
            </FormField>
          );
        })}
        {anyCountry && (
          <FormField id={partId('country')} label="Country" error={partErrors.country}>
            <Select
              value={address.country}
              autoComplete="country"
              className="max-w-xs"
              onChange={(event) => {
                change({ ...address, country: event.currentTarget.value });
              }}
            >
              {countries.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
        )}
      </div>
    </FieldGroup>
  );
}
