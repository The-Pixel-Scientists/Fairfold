// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Finds a person to export or erase. The term goes in the request body and
// stays in this page's state: never in the address, history or storage. It
// searches the shared record, which every organisation has, and not the CRM,
// which one may have switched off.

import { ProblemError } from '@pixel-scientists/domain/api';
import { messageForIssue } from '@pixel-scientists/domain/platform';
import {
  SEARCH_LIST_LIMIT,
  searchRequestSchema,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Link,
  NeedsSharedRecord,
  PageHeader,
  buttonClassName,
  formText,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { callApi } from '../../api.ts';
import { SettingsLayout } from '../settings/SettingsFrame.tsx';
import { personPath } from './paths.ts';

interface Found {
  readonly results: readonly { readonly id: string; readonly label: string }[];
  readonly more: boolean;
}

async function search(term: string): Promise<Found> {
  const body = searchRequestSchema.safeParse({
    term,
    modules: ['party'],
    limit: SEARCH_LIST_LIMIT,
  });
  if (!body.success) {
    const message = body.error.issues[0] ? messageForIssue(body.error.issues[0]) : '';
    throw new ProblemError(400, message, { errors: [{ field: 'body.term', message }] });
  }
  const found = await callApi(searchTerm, { body: body.data });
  if (found.audience !== 'staff') return { results: [], more: false };
  return {
    results: found.groups
      .flatMap((group) => group.results)
      .filter((result) => result.kind === 'party.person'),
    more: found.groups.some((group) => group.more),
  };
}

/** Finds a person by name or email address, then goes to their page. */
export default function FindPage() {
  const [found, setFound] = useState<Found | null>(null);
  const canFind = useCan('party.records.read');
  const form = useSubmit(['term'], async (data) => {
    setFound(await search(formText(data, 'term')));
  });

  return (
    <SettingsLayout wide>
      <PageHeader
        title="Subject access and erasure"
        description="Find a person, then export everything held about them or erase their personal data. Both ask you to confirm it is you first."
      />
      {canFind ? (
        <form
          noValidate
          onSubmit={form.onSubmit}
          aria-label="Find a person"
          className="flex max-w-md flex-col gap-4"
        >
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <FormField
            label="Name or email address"
            id="term"
            hint="Enter at least 2 characters."
            error={form.errorFor('term')}
          >
            <Input name="term" type="search" autoComplete="off" spellCheck={false} />
          </FormField>
          <div>
            <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
              Find person
            </Button>
          </div>
        </form>
      ) : (
        <NeedsSharedRecord label="Find a person" />
      )}
      <p role="status" className="text-body text-muted">
        {found === null
          ? ''
          : found.results.length === 0
            ? 'No people found.'
            : `${found.results.length}${found.more ? ' or more' : ''} ${found.results.length === 1 ? 'person' : 'people'} found.`}
      </p>
      {found !== null && (
        <>
          <DataTable<Found['results'][number]>
            caption="People found"
            captionHidden
            rows={found.results}
            rowKey={(row) => row.id}
            empty={
              <EmptyState title="No people found">
                <p>
                  Check the spelling, or try an email address. A person with no record in your
                  funder cannot be found here.
                </p>
              </EmptyState>
            }
            columns={[
              { key: 'name', header: 'Name', rowHeader: true, cell: (row) => row.label },
              {
                key: 'action',
                header: <span className="sr-only">Action</span>,
                align: 'end',
                cell: (row) => (
                  <Link
                    to={personPath(row.id)}
                    aria-label={`Choose ${row.label}`}
                    className={buttonClassName('secondary')}
                  >
                    Choose
                  </Link>
                ),
              },
            ]}
          />
        </>
      )}
    </SettingsLayout>
  );
}
