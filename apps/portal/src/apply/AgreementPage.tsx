// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The agreement a funder offers with an award: its terms in full, the
// conditions that must be met before money moves, and the payments, with a
// box to tick and a button to accept it on the organisation's behalf. Once
// accepted, the page shows when. Where the funder asks for more than one
// person's signature (ADR 0121), each signs here as themselves, and the page
// says who has and how many are still to come.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  dateFormatOf,
  formatMoney,
  isCurrency,
  momentWords,
} from '@pixel-scientists/domain/platform';
import {
  acceptApplicantAgreement,
  agreementStates,
  awardMessages,
  conditionStates,
  getApplicantAgreement,
  getApplication,
  signaturesToCome,
  signerRoleSchema,
} from '@pixel-scientists/grants/contracts';
import type {
  ApplicantAgreement,
  Application,
  SignedCondition,
} from '@pixel-scientists/grants/contracts';
import {
  Button,
  Checkbox,
  Disclosure,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Tag,
  buttonLook,
  useParams,
  useTenantDay,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath, peoplePath, PROFILE_PATH } from '../paths.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { toSign } from './grantLink.tsx';
import { OfferWithdrawn } from './status.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

interface Loaded {
  application: Application;
  agreement: ApplicantAgreement;
}

const dateFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const formatDate = (date: string) => dateFormat.format(new Date(`${date.slice(0, 10)}T00:00Z`));
/** An amount in the grant's currency, its round's (#144). */
const pounds = (amountMinor: number, currency: string) =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** What a condition holds back and what meets it, as the signer agrees to it. */
function conditionTerms(
  {
    payment,
    report,
    reportDueOn = null,
  }: Partial<Pick<SignedCondition, 'payment' | 'report' | 'reportDueOn'>>,
  currency: string,
): string {
  if (payment === undefined) return '';
  const held =
    payment === null
      ? 'Holds back every payment'
      : `Holds back payment ${String(payment.number)}, ${pounds(payment.amountMinor, currency)} due ${formatDate(payment.dueOn)}`;
  return report === null || report === undefined
    ? `${held}.`
    : `${held}. Met when ${report}${reportDueOn === null ? '' : `, due ${formatDate(reportDueOn)},`} is accepted.`;
}

const notSent = (several: boolean) =>
  several
    ? 'Your signature was not sent. Check your connection and select Sign again.'
    : 'Your acceptance was not sent. Check your connection and select Accept again.';

const people = (count: number) => (count === 1 ? '1 person' : `${String(count)} people`);

/** Who has signed, where more than one person signs, and what is left to do. */
function WhoSigns({
  applicationId,
  loaded,
}: {
  applicationId: string;
  loaded: ApplicantAgreement;
}) {
  const timeZone = useTenantTimeZone();
  const moment = (iso: string) => {
    const { day, time } = momentWords(new Date(iso), timeZone);
    return `${day} at ${time}`;
  };
  const { agreement, maySign, you } = loaded;
  if (agreement === null || agreement.signaturesNeeded === 1) return null;
  const { signaturesNeeded, signatures, state, earlier } = agreement;
  const fingerprint = signatures.find(({ counts }) => counts)?.fingerprint ?? '';
  const waiting = state === 'offered' && !loaded.closed && !loaded.offerWithdrawn;
  const toCome = signaturesToCome(agreement);
  return (
    <Block title="Who signs">
      <div className="flex max-w-prose flex-col gap-3 text-body text-ink">
        {waiting && (
          <p>
            {people(signaturesNeeded)} at your organisation must sign this agreement, each signed in
            as themselves. {toCome === 1 ? '1 signature is' : `${String(toCome)} signatures are`}{' '}
            still needed.
          </p>
        )}
        {signatures.length > 0 && (
          <ul aria-label="Signatures" className="flex flex-col gap-2">
            {signatures.map(({ id, name, role, signedAt, counts }) => (
              <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  {name ?? 'Somebody whose record has been erased'}
                  {role === '' ? '' : `, ${role}`}, signed {moment(signedAt)}
                </span>
                {!counts && <Tag tone="warning">Needs to sign again</Tag>}
              </li>
            ))}
          </ul>
        )}
        {earlier.length > 0 && (
          <div className="text-sm text-muted">
            <p>Signatures ended by a change, or when the funder took back the offer:</p>
            <ul aria-label="Earlier signatures" className="list-disc pl-5">
              {earlier.map(({ id, name, role, signedAt }) => (
                <li key={id}>
                  {name ?? 'Somebody whose record has been erased'}
                  {role === '' ? '' : `, ${role}`}, signed {moment(signedAt)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {fingerprint !== '' && (
          <p className="text-sm text-muted">
            Fingerprint of what was signed (SHA-256):{' '}
            <span className="font-mono break-all">{fingerprint}</span>
          </p>
        )}
        {signatures.some(({ counts }) => !counts) && (
          <p>
            The grant, its dates, payments or conditions changed after somebody signed. They need to
            read the agreement again and sign it as it is now.
          </p>
        )}
        {waiting && you.signed && <p>You have signed. The rest is up to your colleagues.</p>}
        {waiting && !you.maySign && (
          <p>
            You cannot sign it yourself. The applicant can, and so can any colleague they let
            submit.
          </p>
        )}
        {waiting && maySign < signaturesNeeded && (
          <p>
            Only {people(maySign)} on this application can sign.{' '}
            {you.applicant ? 'You need to' : 'The applicant needs to'}{' '}
            <Link to={peoplePath(applicationId)}>invite a colleague</Link> and let them submit, so
            that they can sign too.
          </p>
        )}
      </div>
    </Block>
  );
}

/** What the funder offered before, whoever signed it: nobody loses sight of what they were asked to agree. */
function EarlierTerms({ loaded }: { loaded: ApplicantAgreement }) {
  const timeZone = useTenantTimeZone();
  const moment = (iso: string) => {
    const { day, time } = momentWords(new Date(iso), timeZone);
    return `${day} at ${time}`;
  };
  const offers = loaded.agreement?.earlierOffers ?? [];
  if (offers.length === 0) return null;
  return (
    <Block title="Terms offered before">
      <div className="flex max-w-prose flex-col gap-3 text-body text-ink">
        <p>The funder took these back, so nobody is held to them.</p>
        {offers.map(({ offer, offeredAt, terms, signatures }) => (
          <Disclosure key={offer} label={`Terms offered ${moment(offeredAt)}`}>
            <div className="mt-2 flex flex-col gap-2">
              <div className="whitespace-pre-line">{terms}</div>
              {signatures.length === 0 ? (
                <p className="text-sm text-muted">Nobody had signed them.</p>
              ) : (
                <ul
                  aria-label="Who signed these terms"
                  className="list-disc pl-5 text-sm text-muted"
                >
                  {signatures.map(({ id, name, role, signedAt }) => (
                    <li key={id}>
                      {name ?? 'Somebody whose record has been erased'}
                      {role === '' ? '' : `, ${role}`}, signed {moment(signedAt)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Disclosure>
        ))}
      </div>
    </Block>
  );
}

const CONFIRM = 'agreement-confirm';
const ROLE = 'agreement-role';

function Accept({
  applicationId,
  loaded,
  onAccepted,
}: {
  applicationId: string;
  loaded: ApplicantAgreement;
  onAccepted: (agreement: ApplicantAgreement) => void;
}) {
  const [ticked, setTicked] = useState(false);
  const [role, setRole] = useState('');
  const [errors, setErrors] = useState<{ fieldId: string; message: string }[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const several = (loaded.agreement?.signaturesNeeded ?? 1) > 1;

  function refuse(next: typeof errors) {
    setErrors(next);
    setAttempt((count) => count + 1);
  }

  async function accept() {
    if (pending) return;
    const typed = signerRoleSchema.safeParse(role);
    const missing = [
      ...(several && role.trim() === ''
        ? [{ fieldId: ROLE, message: awardMessages.signerRole }]
        : typed.success
          ? []
          : [
              {
                fieldId: ROLE,
                message: typed.error.issues[0]?.message ?? awardMessages.signerRoleTooLong,
              },
            ]),
      ...(ticked
        ? []
        : [
            {
              fieldId: CONFIRM,
              message: 'Tick the box to say your organisation accepts the terms.',
            },
          ]),
    ];
    if (missing.length > 0) {
      refuse(missing);
      return;
    }
    setPending(true);
    try {
      onAccepted(
        await callApi(acceptApplicantAgreement, {
          params: { applicationId },
          body: {
            confirm: true,
            ...(loaded.reads === null ? {} : { reads: loaded.reads }),
            ...(several ? { role } : {}),
          },
        }),
      );
    } catch (error) {
      refuse([
        {
          fieldId: CONFIRM,
          message: error instanceof ProblemError ? error.detail : notSent(several),
        },
      ]);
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
      <ErrorSummary key={attempt} errors={errors} />
      {several && (
        <FormField
          id={ROLE}
          label="Your role at the organisation"
          hint="Such as chair of trustees, or treasurer. The funder and your colleagues see it beside your name."
          error={errors.find(({ fieldId }) => fieldId === ROLE)?.message}
          className="w-full max-w-md"
        >
          <Input
            autoComplete="organization-title"
            value={role}
            onChange={(event) => {
              setRole(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
      <div id={CONFIRM}>
        <Checkbox
          label="I can accept these terms for my organisation, and I do"
          checked={ticked}
          onCheckedChange={setTicked}
        />
      </div>
      <div>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          {several ? 'Sign the agreement' : 'Accept the agreement'}
        </Button>
      </div>
    </form>
  );
}

function Agreement({ application, agreement: first }: Loaded) {
  const tenantDay = useTenantDay();
  const [loaded, setLoaded] = useState(first);
  const [notice, setNotice] = useState('');
  const { agreement, conditions, dates, payments } = loaded;
  const several = (agreement?.signaturesNeeded ?? 1) > 1;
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
                ? `Accepted on ${formatDate(tenantDay(agreement.acceptedAt))}`
                : `Offered with a grant of ${pounds(loaded.awardMinor, loaded.currency)}`}
              <Tag tone={agreement.state === 'accepted' ? 'success' : 'warning'}>
                {agreement.state !== 'offered'
                  ? agreementStates[agreement.state]
                  : toSign(loaded)
                    ? 'Waiting for you'
                    : 'Waiting for others'}
              </Tag>
            </p>
            {dates !== null && dates.endsOn !== null && (
              <p className="text-body text-ink">
                {dates.startsOn === null
                  ? `The grant ends on ${formatDate(dates.endsOn)}.`
                  : `The grant runs from ${formatDate(dates.startsOn)} to ${formatDate(dates.endsOn)}.`}
              </p>
            )}
            <div className="max-w-prose whitespace-pre-line text-body text-ink">
              {agreement.terms}
            </div>
          </div>
        </Block>
      )}
      {conditions.length > 0 && (
        <Block title="Conditions">
          <p className="mb-3 max-w-prose text-body text-ink">
            A payment is made once the conditions that hold it back are met.
          </p>
          <ul className="flex flex-col gap-2">
            {conditions.map((condition) => (
              <li key={condition.id} className="flex flex-col gap-1 text-body text-ink">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {condition.title}
                  <Tag tone={condition.state === 'open' ? 'neutral' : 'success'}>
                    {conditionStates[condition.state]}
                  </Tag>
                </span>
                <span className="text-sm text-muted empty:hidden">
                  {conditionTerms(condition, loaded.currency)}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {loaded.offerWithdrawn && <OfferWithdrawn />}
      {agreement !== null && !agreement.conditionsKept && conditions.length > 0 && (
        <p className="max-w-prose text-sm text-muted">
          This agreement was accepted before the conditions were kept with it, so these are the
          conditions as they stand today.
        </p>
      )}
      {agreement !== null && agreement.conditionsSigned !== null && (
        <Block title="Conditions when it was signed">
          <p className="max-w-prose text-body text-ink">
            The funder has changed the conditions since the agreement was accepted.{' '}
            {agreement.conditionsSigned.length === 0
              ? 'It was signed with none. Ask the funder if you did not expect this.'
              : 'It was signed with these. Ask the funder if you did not expect this.'}
          </p>
          {agreement.conditionsSigned.length > 0 && (
            <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-body text-ink">
              {agreement.conditionsSigned.map((condition, index) => (
                <li key={`${String(index)} ${condition.title}`}>
                  {condition.title}
                  <span className="block text-sm text-muted">
                    {conditionTerms(condition, loaded.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}
      {payments.length > 0 && (
        <Block title="Payments">
          {/* Numbered, because a condition says which payment it holds back. */}
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            {payments.map((payment, index) => (
              <li key={String(index)} className="text-body text-ink">
                {pounds(payment.amountMinor, loaded.currency)} due {formatDate(payment.dueOn)}
                {payment.paid ? ', paid' : ''}
                {payment.condition !== '' && (
                  <span className="block text-sm text-muted">
                    It depends on this: {payment.condition}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </Block>
      )}
      <WhoSigns applicationId={application.id} loaded={loaded} />
      <EarlierTerms loaded={loaded} />
      {toSign(loaded) && !loaded.closed && (
        <Block title={several ? 'Sign the agreement' : 'Accept the agreement'}>
          {several && !loaded.you.named ? (
            <p className="max-w-prose text-body text-ink">
              Your colleagues and the funder see who signed. Add your name to{' '}
              <Link to={PROFILE_PATH}>your details</Link>, then come back here to sign.
            </p>
          ) : (
            <Accept
              applicationId={application.id}
              loaded={loaded}
              onAccepted={(accepted) => {
                setLoaded(accepted);
                setNotice(
                  accepted.agreement?.state === 'offered'
                    ? 'You have signed the agreement. It still needs somebody else to sign it.'
                    : 'Agreement accepted. The funder has been told.',
                );
              }}
            />
          )}
        </Block>
      )}
      <div>
        <Link to={applicationPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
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
      ...placeOf(loaded.application, 'Grant agreement'),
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
