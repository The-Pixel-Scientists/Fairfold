// SPDX-License-Identifier: AGPL-3.0-or-later

import { countryChoices } from '@pixel-scientists/party/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Panel,
  Select,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
  SaidNotice,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useMemo, useState } from 'react';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import { MAX_COUNTRIES } from '../../contracts/index.ts';
import type { SubmissionCountries } from '../../contracts/index.ts';
import { loadCountries, saveCountries } from './loaders.ts';

type Role = 'work' | 'benefit';

const ROLES: readonly { role: Role; title: string; hint: string; none: string }[] = [
  {
    role: 'work',
    title: 'Where the work happens',
    hint: 'The countries where the funded work takes place.',
    none: 'No countries recorded.',
  },
  {
    role: 'benefit',
    title: 'Who benefits',
    hint: 'The countries whose people benefit, which can differ from where the work happens.',
    none: 'No countries recorded.',
  },
];

/** A country's name in the reader's English, or its code where the browser has none. */
function useCountryNames(): (code: string) => string {
  return useMemo(() => {
    const names = new Intl.DisplayNames(LANGUAGE, { type: 'region' });
    return (code: string) => names.of(code) ?? code;
  }, []);
}

function CountryList({
  role,
  codes,
  onRemove,
}: {
  role: (typeof ROLES)[number];
  codes: readonly string[];
  onRemove?: (code: string) => void;
}) {
  const nameOf = useCountryNames();
  if (codes.length === 0) return <p className="text-body text-muted">{role.none}</p>;
  return (
    <ul role="list" className="flex flex-wrap gap-2">
      {codes.map((code) => (
        <li
          key={code}
          className="flex items-center gap-1 rounded-md border border-divider bg-sunken/50 px-2 py-1 text-body text-ink"
        >
          {nameOf(code)}
          {onRemove && (
            <Button
              variant="quiet"
              onClick={() => {
                onRemove(code);
              }}
            >
              Remove<span className="sr-only"> {nameOf(code)}</span>
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function CountriesEditor({
  submissionId,
  saved,
  onDone,
}: {
  submissionId: string;
  saved: SubmissionCountries;
  onDone: (countries: SubmissionCountries | null) => void;
}) {
  const [lists, setLists] = useState(saved);
  const opened = useOpened({ updatedAt: saved.updatedAt ?? null });
  const [adding, setAdding] = useState<Record<Role, string>>({ work: '', benefit: '' });
  const [announcement, setAnnouncement] = useState('');
  const nameOf = useCountryNames();
  const choices = useMemo(() => countryChoices(), []);
  const form = useSubmit(['countries-work', 'countries-benefit'], async () => {
    // A country still chosen in a box, and not yet added with "Add", is saved too.
    const chosen = (role: Role): string[] => {
      const code = adding[role];
      const full = lists[role].length >= MAX_COUNTRIES;
      return code === '' || lists[role].includes(code) || full
        ? lists[role]
        : [...lists[role], code];
    };
    const body = { work: chosen('work'), benefit: chosen('benefit') };
    onDone(await opened((options) => saveCountries(submissionId, body, options)));
  });

  function add(role: Role) {
    const code = adding[role];
    if (code === '' || lists[role].includes(code) || lists[role].length >= MAX_COUNTRIES) return;
    setLists({ ...lists, [role]: [...lists[role], code] });
    setAdding({ ...adding, [role]: '' });
    setAnnouncement(`${nameOf(code)} added`);
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {ROLES.map((role) => (
        <fieldset key={role.role} className="flex flex-col gap-2">
          <legend className="text-base font-semibold text-ink">{role.title}</legend>
          <p className="text-sm text-muted">{role.hint}</p>
          <CountryList
            role={role}
            codes={lists[role.role]}
            onRemove={(code) => {
              setLists({ ...lists, [role.role]: lists[role.role].filter((c) => c !== code) });
              setAnnouncement(`${nameOf(code)} removed`);
            }}
          />
          <div className="flex flex-wrap items-end gap-2">
            <FormField
              id={`countries-${role.role}`}
              label={`Add a country to ${role.title.toLowerCase()}`}
              error={form.errorFor(`countries-${role.role}`)}
              className="w-72"
            >
              <Select
                value={adding[role.role]}
                onChange={(event) => {
                  setAdding({ ...adding, [role.role]: event.currentTarget.value });
                }}
              >
                <option value="">Choose a country</option>
                {choices
                  .filter(({ code }) => !lists[role.role].includes(code))
                  .map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
              </Select>
            </FormField>
            <Button
              onClick={() => {
                add(role.role);
              }}
            >
              Add<span className="sr-only"> to {role.title.toLowerCase()}</span>
            </Button>
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save countries
        </Button>
        <Button
          variant="quiet"
          onClick={() => {
            onDone(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Where a grant's work happens and whose people benefit. Anyone who reads
 * the submission sees them; staff who record decisions change them.
 */
export function CountriesSection({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadCountries, submissionId);
  const canChange = useCan('grants.decisions.record');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<SubmissionCountries | null>(null);
  const [notice, setNotice] = useState('');

  return (
    <Panel
      title="Countries"
      actions={
        canChange && !editing && state.status === 'ready' ? (
          <Button
            onClick={() => {
              setEditing(true);
              setNotice('');
            }}
          >
            Change countries
          </Button>
        ) : undefined
      }
    >
      <SaidNotice>{notice}</SaidNotice>
      <WhenLoaded state={state} label="Loading the countries" retry={retry}>
        {(loaded) => {
          const countries = saved ?? loaded;
          return editing ? (
            <CountriesEditor
              submissionId={submissionId}
              saved={countries}
              onDone={(result) => {
                if (result !== null) {
                  setSaved(result);
                  setNotice('Countries saved.');
                }
                setEditing(false);
              }}
            />
          ) : (
            <div className="flex flex-col gap-4">
              {ROLES.map((role) => (
                <section key={role.role} className="flex flex-col gap-2">
                  <h3 className="text-base font-semibold text-ink">{role.title}</h3>
                  <CountryList role={role} codes={countries[role.role]} />
                </section>
              ))}
            </div>
          );
        }}
      </WhenLoaded>
    </Panel>
  );
}
