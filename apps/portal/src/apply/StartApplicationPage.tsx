// SPDX-License-Identifier: AGPL-3.0-or-later
//
// "Start application" asks which organisation is applying, then starts the
// application on the round's published form. In a round for individuals
// (#209) the applicant applies as themselves, choosing the organisation that
// hosts their work when the round asks for one.

import { ProblemError } from '@pixel-scientists/domain/api';
import { getOpenRound, startApplication } from '@pixel-scientists/grants/contracts';
import type { OpenRoundDetail } from '@pixel-scientists/grants/contracts';
import { legalForms, listMyOrganisations } from '@pixel-scientists/party/contracts';
import type { PortalOrganisationList } from '@pixel-scientists/party/contracts';
import {
  EmptyState,
  ErrorSummary,
  Link,
  RadioGroup,
  buttonClassName,
  useNavigate,
  useParams,
  useSubmit,
  useWording,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { SubmitButton } from '../auth/fields.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { useRead } from '../party/useRead.ts';
import { SavedNotice } from '../party/Saved.tsx';
import { PROGRAMMES_PATH, addOrganisationPath, applicationPath, programmePath } from '../paths.ts';
import { ApplyPage, ApplyScreen } from './parts.tsx';
import type { View } from './parts.tsx';

const FIELD = 'organisationId';
const CHOOSE = 'Choose the organisation that is applying.';
const TITLE = 'Who is applying?';

const programmes = { label: 'Programmes you can apply to', to: PROGRAMMES_PATH };

const HOST = 'hostOrganisationId';
const NO_HOST = 'none';
const CHOOSE_HOST = 'Choose the organisation hosting your work.';

/** A round for individuals: the applicant applies as themselves, with a host organisation when asked. */
function IndividualStartForm({
  round,
  organisations,
}: {
  round: OpenRoundDetail;
  organisations: PortalOrganisationList['organisations'];
}) {
  const navigate = useNavigate();
  const word = useWording();
  const host = round.host ?? 'none';
  const [chosen, setChosen] = useState(
    host === 'required' && organisations.length === 1 ? (organisations[0]?.id ?? '') : '',
  );
  const form = useSubmit([HOST], async () => {
    if (host === 'required' && (chosen === '' || chosen === NO_HOST)) {
      throw new ProblemError(400, CHOOSE_HOST, {
        errors: [{ field: HOST, message: CHOOSE_HOST }],
      });
    }
    const hostOrganisationId =
      host === 'none' || chosen === '' || chosen === NO_HOST ? undefined : chosen;
    const application = await callApi(startApplication, {
      params: { roundId: round.id },
      body: hostOrganisationId === undefined ? {} : { hostOrganisationId },
    });
    navigate(applicationPath(application.id));
  });

  if (host === 'required' && organisations.length === 0) {
    return (
      <EmptyState
        title="Add the organisation hosting your work"
        action={
          <Link to={addOrganisationPath(round.id)} className={buttonClassName('primary')}>
            Add an organisation
          </Link>
        }
      >
        <p>
          This programme asks which {word('applicant.organisation')} hosts your work, such as the
          one you work or study at. Add it, then come back to start.
        </p>
      </EmptyState>
    );
  }
  const options = [
    ...(host === 'optional'
      ? [{ value: NO_HOST, label: 'No host organisation', hint: 'You are applying on your own.' }]
      : []),
    ...organisations.map(({ id, name, legalForm }) => ({
      value: id,
      label: <span className="[overflow-wrap:anywhere]">{name}</span>,
      hint: legalForms[legalForm],
    })),
  ];
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-8">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {host === 'none' ? null : (
        <RadioGroup
          id={HOST}
          legend={host === 'required' ? 'Host organisation' : 'Host organisation (optional)'}
          name={HOST}
          hint="The organisation hosting your work. You cannot change this once you have started."
          value={chosen}
          onValueChange={setChosen}
          error={form.errorFor(HOST)}
          options={options}
        />
      )}
      <SubmitButton pending={form.pending} label="Start application" pendingLabel="Starting…" />
      {host === 'none' ? null : (
        <div>
          <Link
            to={addOrganisationPath(round.id)}
            className="inline-flex min-h-control items-center"
          >
            Add another organisation
          </Link>
        </div>
      )}
    </form>
  );
}

function StartForm({
  round,
  organisations,
}: {
  round: OpenRoundDetail;
  organisations: PortalOrganisationList['organisations'];
}) {
  const navigate = useNavigate();
  const word = useWording();
  const [chosen, setChosen] = useState(
    organisations.length === 1 ? (organisations[0]?.id ?? '') : '',
  );
  const form = useSubmit([FIELD], async () => {
    if (chosen === '') {
      throw new ProblemError(400, CHOOSE, { errors: [{ field: FIELD, message: CHOOSE }] });
    }
    const application = await callApi(startApplication, {
      params: { roundId: round.id },
      body: { organisationId: chosen },
    });
    navigate(applicationPath(application.id));
  });

  if (organisations.length === 0) {
    return (
      <EmptyState
        title="Add your organisation first"
        action={
          <Link to={addOrganisationPath(round.id)} className={buttonClassName('primary')}>
            Add your organisation
          </Link>
        }
      >
        <p>
          Tell us about the {word('applicant.organisation')} you are applying for. You will need its
          address, and its {word('applicant.registration_number')} if it has one.
        </p>
      </EmptyState>
    );
  }
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-md flex-col gap-8">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <RadioGroup
        id={FIELD}
        legend="Organisation"
        name={FIELD}
        hint="You cannot change this once you have started."
        value={chosen}
        onValueChange={setChosen}
        error={form.errorFor(FIELD)}
        options={organisations.map(({ id, name, legalForm }) => ({
          value: id,
          label: <span className="[overflow-wrap:anywhere]">{name}</span>,
          hint: legalForms[legalForm],
        }))}
      />
      <SubmitButton pending={form.pending} label="Start application" pendingLabel="Starting…" />
      <div>
        <Link to={addOrganisationPath(round.id)} className="inline-flex min-h-control items-center">
          Add another organisation
        </Link>
      </div>
    </form>
  );
}

function startView([round, { organisations }]: [OpenRoundDetail, PortalOrganisationList]): View {
  if (round.applicants === 'individuals') {
    return {
      heading: {
        title: 'Apply as yourself',
        breadcrumbs: [
          homeCrumb,
          programmes,
          { label: round.programme.title, to: programmePath(round.id) },
          { label: 'Start application' },
        ],
        intro: (
          <p>
            This programme is for individuals, so the application is in your own name.
            {(round.host ?? 'none') === 'none'
              ? null
              : ' Choose the organisation hosting your work, such as the one you work or study at.'}
          </p>
        ),
      },
      body: (
        <div className="flex flex-col gap-6">
          <SavedNotice />
          <IndividualStartForm round={round} organisations={organisations} />
        </div>
      ),
    };
  }
  return {
    heading: {
      title: TITLE,
      breadcrumbs: [
        homeCrumb,
        programmes,
        { label: round.programme.title, to: programmePath(round.id) },
        { label: 'Start application' },
      ],
      intro: <p>Choose the organisation this application is for.</p>,
    },
    body: (
      <div className="flex flex-col gap-6">
        <SavedNotice />
        <StartForm round={round} organisations={organisations} />
      </div>
    ),
  };
}

function Start() {
  const { roundId = '' } = useParams();
  const read = useCallback(
    () =>
      Promise.all([
        callApi(getOpenRound, { params: { roundId } }),
        callApi(listMyOrganisations, {}),
      ]),
    [roundId],
  );
  const { read: state, retry } = useRead(read);
  return (
    <ApplyPage
      read={state}
      retry={retry}
      loading={{
        title: TITLE,
        breadcrumbs: [homeCrumb, programmes, { label: 'Start application' }],
      }}
      missing={{
        text: 'This programme is not taking applications. It may have closed.',
        to: PROGRAMMES_PATH,
        link: 'See programmes you can apply to',
      }}
      view={startView}
    />
  );
}

/** Which organisation is applying: `/programmes/:roundId/start`. */
export default function StartApplicationPage() {
  return (
    <ApplyScreen>
      <Start />
    </ApplyScreen>
  );
}
