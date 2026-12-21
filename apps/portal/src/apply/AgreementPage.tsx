// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The agreement a funder offers with an award: its terms in full, the
// conditions that must be met before money moves, and the payments, with a
// box to tick and a button to accept it on the organisation's behalf. Once
// accepted, the page shows when.

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import {
  acceptApplicantAgreement,
  agreementStates,
  conditionStates,
  getApplicantAgreement,
  getApplication,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantAgreement, Application } from '@pixel-scientists/grants/contracts';
import {
  Button,
  Checkbox,
  ErrorSummary,
  Link,
  Tag,
  buttonClassName,
  useParams,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { crumbs, loadingApplication, nameOf, noApplication } from './views.tsx';

interface Loaded {
  application: Application;
  agreement: ApplicantAgreement;
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const formatDate = (date: string) => dateFormat.format(new Date(`${date.slice(0, 10)}T00:00Z`));
/** An amount in the grant's currency, its round's (#144). */
const pounds = (amountMinor: number, currency: string) =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

const notSent = 'Your acceptance was not sent. Check your connection and select Accept again.';

function Accept({
  applicationId,
  onAccepted,
}: {
  applicationId: string;
  onAccepted: (agreement: ApplicantAgreement) => void;
}) {
  const [ticked, setTicked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  async function accept() {
    if (pending) return;
    if (!ticked) {
      setProblem('Tick the box to say your organisation accepts the terms.');
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    try {
      onAccepted(
        await callApi(acceptApplicantAgreement, {
          params: { applicationId },
          body: { confirm: true },
        }),
      );
    } catch (error) {
      setProblem(error instanceof ProblemError ? error.detail : notSent);
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void accept();
      }}
    >
      <ErrorSummary
        key={attempt}
        errors={problem === null ? [] : [{ fieldId: 'agreement-confirm', message: problem }]}
      />
      <div id="agreement-confirm">
        <Checkbox
          label="I can accept these terms for my organisation, and I do"
          checked={ticked}
          onCheckedChange={setTicked}
        />
      </div>
      <div>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Accept the agreement
        </Button>
      </div>
    </form>
  );
}

function Agreement({ application, agreement: first }: Loaded) {
  const [loaded, setLoaded] = useState(first);
  const [notice, setNotice] = useState('');
  const { agreement, conditions, payments } = loaded;
  return (
    <>
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      {agreement === null ? (
        <Block title="Grant agreement">
          <p className="max-w-prose text-body text-ink">
            The funder has not offered an agreement with this grant.
          </p>
        </Block>
      ) : (
        <Block title="Terms">
          <div className="flex flex-col gap-4">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
              {agreement.state === 'accepted' && agreement.acceptedAt !== null
                ? `Accepted on ${formatDate(agreement.acceptedAt)}`
                : `Offered with a grant of ${pounds(loaded.awardMinor, loaded.currency)}`}
              <Tag tone={agreement.state === 'accepted' ? 'success' : 'warning'}>
                {agreement.state === 'offered'
                  ? 'Waiting for you'
                  : agreementStates[agreement.state]}
              </Tag>
            </p>
            <div className="max-w-prose whitespace-pre-line text-body text-ink">
              {agreement.terms}
            </div>
          </div>
        </Block>
      )}
      {conditions.length > 0 && (
        <Block title="Conditions">
          <p className="mb-3 max-w-prose text-body text-ink">The funder pays once these are met.</p>
          <ul className="flex flex-col gap-2">
            {conditions.map((condition) => (
              <li
                key={condition.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink"
              >
                {condition.title}
                <Tag tone={condition.state === 'open' ? 'neutral' : 'success'}>
                  {conditionStates[condition.state]}
                </Tag>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {payments.length > 0 && (
        <Block title="Payments">
          <ul className="flex flex-col gap-2">
            {payments.map((payment, index) => (
              <li key={String(index)} className="text-body text-ink">
                {pounds(payment.amountMinor, loaded.currency)} due {formatDate(payment.dueOn)}
                {payment.paid ? ', paid' : ''}
              </li>
            ))}
          </ul>
        </Block>
      )}
      {agreement?.state === 'offered' && !loaded.closed && (
        <Block title="Accept the agreement">
          <Accept
            applicationId={application.id}
            onAccepted={(accepted) => {
              setLoaded(accepted);
              setNotice('Agreement accepted. The funder has been told.');
            }}
          />
        </Block>
      )}
      <div>
        <Link
          to={applicationPath(application.id)}
          className={buttonClassName('secondary', 'w-full sm:w-auto')}
        >
          Back to your application
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: 'Grant agreement',
      breadcrumbs: crumbs(loaded.application, 'Grant agreement'),
      intro: (
        <p>
          The terms of the grant to {loaded.application.organisation.name} from{' '}
          {nameOf(loaded.application)}. Read them in full before you accept.
        </p>
      ),
    },
    body: <Agreement {...loaded} />,
  };
}

function GrantAgreement() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, agreement] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getApplicantAgreement, { params }),
    ]);
    return { application, agreement };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Grant agreement' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** The agreement offered with an award: `/applications/:applicationId/agreement`. */
export default function AgreementPage() {
  return (
    <ApplyScreen>
      <GrantAgreement />
    </ApplyScreen>
  );
}
