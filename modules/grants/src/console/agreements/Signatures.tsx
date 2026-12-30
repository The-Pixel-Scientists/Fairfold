// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who has signed an agreement for the grantee, and who is still to sign
// (ADR 0121).

import { Tag, useTenantDay } from '@pixel-scientists/ui';

import { signaturesToCome } from '../../contracts/index.ts';
import type { Agreement, SignedCondition } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';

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

export function Signatures({
  agreement,
  maySign,
  currency,
}: {
  agreement: Agreement;
  maySign: number;
  currency: string;
}) {
  const tenantDay = useTenantDay();
  const { signaturesNeeded, signatures, state, conditionsSigned } = agreement;
  const toCome = signaturesToCome(agreement);
  const lapsed = signatures.filter(({ counts }) => !counts).length;
  // One signature, asked of whoever answers, needs no list until it is there.
  if (signaturesNeeded === 1 && signatures.length === 0 && conditionsSigned === null) return null;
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
          {signatures.map(({ id, name, role, signedAt, counts }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
              <span>
                {name ?? 'Somebody whose record has been erased'}
                {role === '' ? '' : `, ${role}`}, signed {formatDate(tenantDay(signedAt))}
              </span>
              {!counts && <Tag tone="warning">Needs to sign again</Tag>}
            </li>
          ))}
        </ul>
      )}
      {lapsed > 0 && (
        <p className="text-sm text-muted">
          The award, its dates, payments or conditions changed after {people(lapsed)} signed. They
          need to read it and sign again. Send them a message to say so.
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
