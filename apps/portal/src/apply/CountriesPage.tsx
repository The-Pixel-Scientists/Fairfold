// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The countries an applicant gives with their application, where its round
// asks for them (migration 0197): where the work happens, and whose people
// benefit. Both lists are saved whole when they select "Save countries", and
// until then live in this page only. Once the application is submitted the
// page reads them back and changes nothing.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  getApplicantCountries,
  getApplication,
  MAX_COUNTRIES,
  setApplicantCountries,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantCountries, Application } from '@pixel-scientists/grants/contracts';
import { countryChoices } from '@pixel-scientists/party/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Link,
  Select,
  buttonLook,
  useLeaveGuard,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

type Role = 'work' | 'benefit';

interface Lists {
  work: string[];
  benefit: string[];
}

interface Loaded {
  application: Application;
  countries: ApplicantCountries;
}

const ROLES: readonly { role: Role; title: string; hint: string; adding: string }[] = [
  {
    role: 'work',
    title: 'Where the work happens',
    hint: 'The countries where you will do the work this application pays for.',
    adding: 'where the work happens',
  },
  {
    role: 'benefit',
    title: 'Who benefits',
    hint: 'The countries whose people benefit. These can differ from where the work happens.',
    adding: 'who benefits',
  },
];

const backLook = buttonLook('secondary', 'w-full sm:w-auto');

function Back({ applicationId }: { applicationId: string }) {
  return (
    <Link to={applicationPath(applicationId)} {...backLook}>
      Back to your application
    </Link>
  );
}

/** A country's name in English, or its code where the browser has none. */
function useCountryNames(): (code: string) => string {
  return useMemo(() => {
    const names = new Intl.DisplayNames(LANGUAGE, { type: 'region' });
    return (code: string) => names.of(code) ?? code;
  }, []);
}

/** The box a problem in the request belongs to: `body.work.2` is the work list's. */
const boxFor = (field: string): string =>
  field.startsWith('body.benefit') ? 'countries-benefit' : 'countries-work';

function CountryList({
  codes,
  onRemove,
}: {
  codes: readonly string[];
  onRemove?: (code: string) => void;
}) {
  const nameOf = useCountryNames();
  if (codes.length === 0) return <p className="text-body text-muted">None yet.</p>;
  return (
    <ul role="list" className="flex flex-wrap gap-2">
      {codes.map((code) => (
        <li
          key={code}
          className="flex items-center gap-1 rounded-md border border-divider px-3 py-1 text-body text-ink"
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

/** The countries read back, for an application that can no longer change. */
function ReadBack({ application, countries }: Loaded) {
  return (
    <>
      {ROLES.map(({ role, title }) => (
        <section key={role} className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold tracking-tight text-ink">{title}</h2>
          <CountryList codes={countries[role]} />
        </section>
      ))}
      <p className="max-w-prose text-body text-muted">
        {application.status === 'in_progress'
          ? 'This round no longer asks for countries, so they cannot change here. Send the funder a message if they need to change.'
          : 'Your application has been sent, so its countries can no longer change here. Send the funder a message if they need to change.'}
      </p>
      <div>
        <Back applicationId={application.id} />
      </div>
    </>
  );
}

/**
 * The lists as they are saved: a country still chosen in a box, and not yet
 * added with "Add", is one the person meant to give, so it is saved too.
 */
function withChosen(lists: Lists, chosen: Record<Role, string>): Lists {
  const one = (role: Role): string[] => {
    const code = chosen[role];
    const full = lists[role].length >= MAX_COUNTRIES;
    return code === '' || lists[role].includes(code) || full ? lists[role] : [...lists[role], code];
  };
  return { work: one('work'), benefit: one('benefit') };
}

function Editor({ application, countries }: Loaded) {
  const navigate = useNavigate();
  const [initial] = useState(() =>
    JSON.stringify({ work: countries.work, benefit: countries.benefit }),
  );
  const [lists, setLists] = useState<Lists>(() => ({
    work: [...countries.work],
    benefit: [...countries.benefit],
  }));
  const [adding, setAdding] = useState<Record<Role, string>>({ work: '', benefit: '' });
  const [announcement, setAnnouncement] = useState('');
  const [done, setDone] = useState(false);
  const opened = useOpened({ updatedAt: countries.updatedAt ?? null });
  const nameOf = useCountryNames();
  const choices = useMemo(() => countryChoices(), []);

  useLeaveGuard(JSON.stringify(lists) !== initial && !done);

  // Leaves once the save is recorded, so the guard above has let go first.
  useEffect(() => {
    if (done) navigate(applicationPath(application.id));
  }, [done, navigate, application.id]);

  const form = useSubmit(['countries-work', 'countries-benefit'], async () => {
    try {
      const params = { applicationId: application.id };
      const body = withChosen(lists, adding);
      await opened((options) => callApi(setApplicantCountries, { params, body }, options));
    } catch (error) {
      if (!(error instanceof ProblemError) || error.errors.length === 0) throw error;
      throw new ProblemError(error.status, error.detail, {
        errors: error.errors.map(({ field, message }) => ({ field: boxFor(field), message })),
      });
    }
    setDone(true);
  });

  function add(role: Role) {
    const code = adding[role];
    if (code === '' || lists[role].includes(code) || lists[role].length >= MAX_COUNTRIES) return;
    setLists({ ...lists, [role]: [...lists[role], code] });
    setAdding({ ...adding, [role]: '' });
    setAnnouncement(`${nameOf(code)} added`);
  }

  function remove(role: Role, code: string) {
    setLists({ ...lists, [role]: lists[role].filter((each) => each !== code) });
    setAnnouncement(`${nameOf(code)} removed`);
    // The button that was pressed goes with its country: focus stays in the same list, on its box.
    document.getElementById(`countries-${role}`)?.focus();
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-8">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {ROLES.map(({ role, title, hint, adding: where }) => (
        <fieldset key={role} className="flex flex-col gap-3">
          <legend className="text-xl font-semibold tracking-tight text-ink">{title}</legend>
          <p className="max-w-prose text-body text-muted">{hint}</p>
          <CountryList
            codes={lists[role]}
            onRemove={(code) => {
              remove(role, code);
            }}
          />
          <div className="flex flex-wrap items-end gap-3">
            <FormField
              id={`countries-${role}`}
              label={`Add a country to ${where}`}
              error={form.errorFor(`countries-${role}`)}
              className="w-full max-w-sm"
            >
              <Select
                value={adding[role]}
                onChange={(event) => {
                  setAdding({ ...adding, [role]: event.currentTarget.value });
                }}
              >
                <option value="">Choose a country</option>
                {choices
                  .filter(({ code }) => !lists[role].includes(code))
                  .map(({ code, name }) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
              </Select>
            </FormField>
            <Button
              aria-disabled={lists[role].length >= MAX_COUNTRIES || undefined}
              onClick={() => {
                add(role);
              }}
            >
              Add<span className="sr-only"> to {where}</span>
            </Button>
          </div>
        </fieldset>
      ))}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          aria-disabled={form.pending || undefined}
          className="w-full sm:w-auto"
        >
          Save countries
        </Button>
        <Back applicationId={application.id} />
      </div>
    </form>
  );
}

function view(loaded: Loaded): View {
  const { application, countries } = loaded;
  const none = countries.work.length === 0 && countries.benefit.length === 0;
  if (countries.request === 'none' && none) {
    return {
      heading: { title: 'Countries', ...placeOf(application, 'Countries') },
      body: (
        <Block title="No countries to give">
          <p className="max-w-prose text-body text-ink">
            This application does not ask for countries.
          </p>
          <div>
            <Back applicationId={application.id} />
          </div>
        </Block>
      ),
    };
  }
  return {
    heading: {
      title: 'Countries',
      ...placeOf(application, 'Countries'),
      intro: countries.canChange ? (
        <>
          <p>
            Say where the work for {nameOf(application)} will happen, and which countries&rsquo;
            people will benefit.
          </p>
          <p>
            {countries.request === 'required'
              ? 'You need at least one country in each list before you can send your application.'
              : 'You can send your application without them.'}
          </p>
        </>
      ) : (
        <p>The countries you gave with your application for {nameOf(application)}.</p>
      ),
    },
    body: countries.canChange ? <Editor {...loaded} /> : <ReadBack {...loaded} />,
  };
}

function Countries() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, countries] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getApplicantCountries, { params }),
    ]);
    return { application, countries };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Countries' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** An application's countries: `/applications/:applicationId/countries`. */
export default function CountriesPage() {
  return (
    <ApplyScreen>
      <Countries />
    </ApplyScreen>
  );
}
