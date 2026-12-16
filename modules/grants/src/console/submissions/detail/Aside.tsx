// SPDX-License-Identifier: AGPL-3.0-or-later

import { legalForms } from '@pixel-scientists/party/contracts';
import { Link, Panel, SummaryList, Tag } from '@pixel-scientists/ui';

import type { Submission } from '../../../contracts/index.ts';

/** A legal form in words; one this list does not know shows as it was stored. */
const legalFormWords = (form: string): string =>
  form === 'individual'
    ? 'Individual, applying in their own name'
    : ((legalForms as Record<string, string>)[form] ?? form);

/** The organisation (or the individual, #209) and the person who applied, beside the answers. */
export function Aside({ submission }: { submission: Submission }) {
  const { organisation, contact, host } = submission;
  const name = [contact.givenName, contact.familyName].filter(Boolean).join(' ');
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
      </Panel>
      <Panel title="Contact">
        <SummaryList
          items={[
            { term: 'Name', value: name === '' ? 'Not given' : name },
            {
              term: 'Email',
              value: (
                <a href={`mailto:${contact.email}`} className="break-all">
                  {contact.email}
                </a>
              ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}
