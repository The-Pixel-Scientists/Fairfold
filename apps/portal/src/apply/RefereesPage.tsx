// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who an applicant names to speak for them (ADR 0117), where the round asks.
// They are named before the application is sent and can change until we have
// written to them.

import {
  getApplication,
  getMyReferees,
  nameReferee,
  removeReferee,
} from '@pixel-scientists/grants/contracts';
import type { Application, MyReferees } from '@pixel-scientists/grants/contracts';
import { Link, buttonLook, useParams } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { Said, useChange } from '../own/parts.tsx';
import { RefereeList, refereesToName } from '../own/Referees.tsx';
import { useRead } from '../party/useRead.ts';
import { applicationPath, submittedPath } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

const TITLE = 'Your referees';

interface Loaded {
  application: Application;
  referees: MyReferees;
}

function Back({ application }: { application: Application }) {
  const sent = application.status !== 'in_progress';
  return (
    <Link
      to={sent ? submittedPath(application.id) : applicationPath(application.id)}
      {...buttonLook('secondary', 'w-full sm:w-auto')}
    >
      Back to your application
    </Link>
  );
}

function Editor({ application, referees: first }: Loaded) {
  const change = useChange(first);
  const { wanted, open, referees } = change.data;
  const left = wanted - referees.length;
  const params = { applicationId: application.id };
  // Once it is sent, it keeps as many as the round asks for, unless one says no.
  const spare = application.status === 'in_progress' || left < 0;
  return (
    <>
      <Said said={change.said} />
      {open && left > 0 && (
        <p className="max-w-prose text-body text-ink">{refereesToName(wanted, referees.length)}</p>
      )}
      <RefereeList
        referees={referees}
        left={left}
        over={!open}
        example="a partner on your last project"
        name={(body) => callApi(nameReferee, { params, body })}
        takeOut={(refereeId) => callApi(removeReferee, { params: { ...params, refereeId } })}
        mayTakeOut={({ asked, answer }) => answer === 'declined' || (!asked && spare)}
        change={change}
      />
      <div>
        <Back application={application} />
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  const { application, referees } = loaded;
  if (referees.wanted === 0 && referees.referees.length === 0) {
    return {
      heading: { title: TITLE, ...placeOf(application, TITLE) },
      body: (
        <Block title="Nobody to name">
          <p className="max-w-prose text-body text-ink">
            This application does not ask for referees.
          </p>
          <div>
            <Back application={application} />
          </div>
        </Block>
      ),
    };
  }
  return {
    heading: {
      title: TITLE,
      ...placeOf(application, TITLE),
      intro: (
        <>
          <p>
            These are people who can tell the funder about you and your work, for your application
            to {nameOf(application)}. Choose someone who does not work for you.
          </p>
          <p>
            Check with them first. Adding them here does not email them. If the funder asks one for
            a reference, they are told who it is about. You can see whether they have answered, but
            not what they wrote.
          </p>
        </>
      ),
    },
    body: <Editor {...loaded} />,
  };
}

function Referees() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, referees] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getMyReferees, { params }),
    ]);
    return { application, referees };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: TITLE }}
      missing={noApplication}
      view={view}
    />
  );
}

/** Who an applicant names to give a reference: `/applications/:applicationId/referees`. */
export default function RefereesPage() {
  return (
    <ApplyScreen>
      <Referees />
    </ApplyScreen>
  );
}
