// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatNumber } from '@pixel-scientists/domain/platform';
import { legalForms } from '@pixel-scientists/party/contracts';
import { Link, Notice, Panel, SummaryList, Tag } from '@pixel-scientists/ui';

import type { Submission } from '../../../contracts/index.ts';
import { SameNumberNote } from '../connected.tsx';
import { submissionPath } from '../paths.ts';

/** A legal form in words; one this list does not know shows as it was stored. */
const legalFormWords = (form: string): string =>
  form === 'individual'
    ? 'Individual, applying in their own name'
    : ((legalForms as Record<string, string>)[form] ?? form);

/** The organisation (or the individual, #209) and the person who applied, beside the answers. */
export function Aside({ submission }: { submission: Submission }) {
  const { organisation, contact, host } = submission;
  const name = [contact.givenName, contact.familyName].filter(Boolean).join(' ');
  const sentAlso = submission.sentAlso ?? [];
  const individual = submission.applicantKind === 'individual';
  return (
    <div className="flex flex-col gap-5">
      {individual && (host ?? null) !== null && (
        <Panel title="Host organisation">
          <SummaryList
            items={[
              {
                term: 'Name',
                value:
                  host?.href === null || host?.href === undefined ? (
                    (host?.name ?? '')
                  ) : (
                    <Link to={host.href}>{host.name}</Link>
                  ),
              },
            ]}
          />
        </Panel>
      )}
      <Panel title={individual ? 'Applicant' : 'Organisation'}>
        <SummaryList
          items={[
            { term: 'Name', value: organisation.name },
            { term: 'Legal form', value: legalFormWords(organisation.legalForm) },
            ...organisation.identifiers.map((identifier) => ({
              term: identifier.scheme,
              value: (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="break-all">{identifier.identifier}</span>
                  <Tag tone={identifier.verified ? 'success' : 'neutral'}>
                    {identifier.verified ? 'Verified' : 'Not verified'}
                  </Tag>
                </span>
              ),
            })),
          ]}
        />
        {(submission.sameNumber ?? []).length > 0 && (
          <Notice tone="warning" title="Another organisation has the same number">
            {submission.sameNumber?.map((other) => (
              <SameNumberNote key={other.organisationId} other={other} />
            ))}
            <p>Applicants type their own numbers, so check which is right before you decide.</p>
          </Notice>
        )}
      </Panel>
      <Panel title="Contact">
        {contact.email === null && (
          <Notice tone="warning" title="Their personal data was erased">
            <p>
              {individual
                ? 'Nobody can be written to about this.'
                : 'This needs a new contact. Agree with the organisation who to write to, and keep them in CRM. Nobody can be made the applicant in their place.'}
            </p>
          </Notice>
        )}
        <SummaryList
          items={[
            { term: 'Name', value: contact.email === null ? 'Erased' : name || 'Not given' },
            {
              term: 'Email',
              value:
                contact.email === null ? (
                  'Erased'
                ) : (
                  <a href={`mailto:${contact.email}`} className="break-all">
                    {contact.email}
                  </a>
                ),
            },
          ]}
        />
        {sentAlso.length > 0 && (
          <div className="flex flex-col gap-1 text-body text-ink">
            <p>
              Sent {formatNumber(sentAlso.length)} other{' '}
              {sentAlso.length === 1 ? 'application' : 'applications'} in this round:
            </p>
            <ul className="list-disc pl-5">
              {sentAlso.map((other) => (
                <li key={other.submissionId} className="wrap-anywhere">
                  <Link to={submissionPath(other.submissionId)}>{other.name}</Link>
                  {other.withdrawn && ' (withdrawn)'}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
    </div>
  );
}
