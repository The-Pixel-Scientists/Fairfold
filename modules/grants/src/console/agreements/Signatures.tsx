// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who has signed an agreement for the grantee, and who is still to sign
// (ADR 0121).

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import { Disclosure, Notice, Tag, useTenantTimeZone } from '@pixel-scientists/ui';

import { signaturesToCome } from '../../contracts/index.ts';
import type {
  Agreement,
  AgreementSignature,
  Award,
  EarlierOffer,
  SignedCondition,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { formatMoment } from '../programme/format.ts';

const inWords = new Intl.ListFormat(LANGUAGE, { type: 'conjunction' });

const people = (count: number) => (count === 1 ? '1 person' : `${String(count)} people`);

/** What a condition held back when it was signed, and what met it. */
function terms({ payment, report, reportDueOn }: SignedCondition, currency: string): string {
  const held =
    payment === null
      ? 'It held back every payment'
      : `It held back payment ${String(payment.number)}, ${pounds(payment.amountMinor, currency)} due ${formatDate(payment.dueOn)}`;
  return report === null
    ? `${held}.`
    : `${held}, until ${report}${reportDueOn === null ? '' : `, due ${formatDate(reportDueOn)},`} was accepted.`;
}

/** How many signatures a change to what the agreement covers would end now. */
export const signedNow = ({ agreement }: Award): number =>
  agreement?.state === 'offered' ? agreement.signatures.filter(({ counts }) => counts).length : 0;

/** Says, before somebody saves a change, that it ends signatures already given. */
export function EndsSignatures({ signed }: { signed: number }) {
  if (signed === 0) return null;
  return (
    <Notice
      tone="warning"
      title={
        signed === 1
          ? '1 person has signed the agreement'
          : `${people(signed)} have signed the agreement`
      }
    >
      If you save a change here, {signed === 1 ? 'they' : 'they all'} must read it and sign again.
      We send the people on the application a message to say so.
    </Notice>
  );
}

const ERASED = 'Somebody whose record has been erased';

/** Says who signed, in what role and when, to the minute. */
function Signed({ name, role, signedAt }: AgreementSignature) {
  const timeZone = useTenantTimeZone();
  return (
    <span>
      {name ?? ERASED}
      {role === '' ? '' : `, ${role}`}, signed {formatMoment(signedAt, timeZone)}
    </span>
  );
}

/** Who could still sign, who has been invited to, and whoever speaks for another organisation too. */
function WhoCan({ signing, toCome }: { signing: Award['signing']; toCome: number }) {
  const { who, invited } = signing;
  const still = who.filter(({ signed }) => !signed);
  const elsewhere = who.filter((one) => one.elsewhere.length > 0);
  return (
    <>
      {toCome > 0 && still.length + invited.length > 0 && (
        <div className="text-body text-ink">
          <p>Who can still sign:</p>
          <ul aria-label="Who can still sign" className="list-disc pl-5">
            {still.map(({ name }, index) => (
              <li key={`${String(index)} ${name ?? ''}`}>{name ?? ERASED}</li>
            ))}
            {invited.map((address) => (
              <li key={address}>{address}, once they accept their invitation</li>
            ))}
          </ul>
        </div>
      )}
      {elsewhere.map(({ name, elsewhere: organisations }, index) => (
        <p key={`${String(index)} ${name ?? ''}`} className="text-sm text-muted">
          {name ?? ERASED} also applies to you for {inWords.format(organisations)}.
        </p>
      ))}
    </>
  );
}

/** What an offer that was taken back said, and who had signed it. */
function EarlierTerms({ offer }: { offer: EarlierOffer }) {
  const timeZone = useTenantTimeZone();
  return (
    <Disclosure label={`Terms offered ${formatMoment(offer.offeredAt, timeZone)}, then taken back`}>
      <div className="mt-2 flex flex-col gap-2 text-body text-ink">
        <div className="whitespace-pre-line rounded border border-divider p-4">{offer.terms}</div>
        {offer.signatures.length === 0 ? (
          <p className="text-sm text-muted">Nobody had signed it.</p>
        ) : (
          <ul aria-label="Who signed these terms" className="list-disc pl-5 text-sm text-muted">
            {offer.signatures.map((signature) => (
              <li key={signature.id}>
                <Signed {...signature} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Disclosure>
  );
}

export function Signatures({
  agreement,
  signing,
  currency,
}: {
  agreement: Agreement;
  signing: Award['signing'];
  currency: string;
}) {
  const { maySign } = signing;
  const {
    signaturesNeeded,
    signatures,
    state,
    conditionsSigned,
    earlier,
    earlierOffers,
    conditionsKept,
  } = agreement;
  const fingerprint = signatures.find(({ counts }) => counts)?.fingerprint ?? '';
  const toCome = signaturesToCome(agreement);
  const lapsed = signatures.filter(({ counts }) => !counts).length;
  // One signature, asked of whoever answers, needs no list until it is there.
  if (
    signaturesNeeded === 1 &&
    signatures.length + earlier.length + earlierOffers.length === 0 &&
    conditionsSigned === null &&
    conditionsKept
  ) {
    return null;
  }
  return (
    <>
      {signaturesNeeded > 1 && state !== 'accepted' && (
        <p className="text-body text-ink">
          {state === 'draft'
            ? `${people(signaturesNeeded)} at the grantee's organisation will sign it.`
            : `${String(signaturesNeeded - toCome)} of ${String(signaturesNeeded)} signatures given.`}
        </p>
      )}
      {signaturesNeeded > 1 && state !== 'accepted' && maySign < signaturesNeeded && (
        <p className="text-sm text-muted">
          Only {people(maySign)} on this application can sign. The applicant can invite a colleague
          from their portal and let them submit, so that they can sign too.
        </p>
      )}
      {signatures.length > 0 && (
        <ul aria-label="Signatures" className="flex flex-col gap-2">
          {signatures.map((signature) => (
            <li
              key={signature.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink"
            >
              <Signed {...signature} />
              {!signature.counts && <Tag tone="warning">Needs to sign again</Tag>}
            </li>
          ))}
        </ul>
      )}
      {signaturesNeeded > 1 && state !== 'accepted' && (
        <WhoCan signing={signing} toCome={state === 'draft' ? 0 : toCome} />
      )}
      {earlier.length > 0 && (
        <div className="text-sm text-muted">
          <p>Signatures ended by a change, or by taking back the offer:</p>
          <ul aria-label="Earlier signatures" className="list-disc pl-5">
            {earlier.map((signature) => (
              <li key={signature.id}>
                <Signed {...signature} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {earlierOffers.map((offer) => (
        <EarlierTerms key={offer.offer} offer={offer} />
      ))}
      {fingerprint !== '' && (
        <p className="text-sm text-muted">
          Fingerprint of what was signed (SHA-256):{' '}
          <span className="font-mono break-all">{fingerprint}</span>
        </p>
      )}
      {lapsed > 0 && (
        <p className="text-sm text-muted">
          The award, its dates, payments or conditions changed after {people(lapsed)} signed. They
          need to read it and sign again. We have sent the people on the application a message to
          say so.
        </p>
      )}
      {!conditionsKept && (
        <p className="text-sm text-muted">
          It was accepted before Fairfold kept the conditions with each signature, so any change to
          them since does not show here. The audit log says when they changed.
        </p>
      )}
      {conditionsSigned !== null && (
        <div className="flex flex-col gap-2 text-body text-ink">
          <p>
            The conditions have changed since it was accepted.{' '}
            {conditionsSigned.length === 0
              ? 'It was signed with none.'
              : 'It was signed with these:'}
          </p>
          {conditionsSigned.length > 0 && (
            <ul aria-label="Conditions when it was signed" className="list-disc pl-5">
              {conditionsSigned.map((condition, index) => (
                <li key={`${String(index)} ${condition.title}`}>
                  {condition.title}
                  <span className="block text-sm text-muted">{terms(condition, currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
