// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a programme funds, on its page (ADR 0116): what applicants read, and
// the postcodes the check of which grants fit compares theirs with.

import { EmptyState, SummaryList, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadProgrammeArea } from './loaders.ts';
import { LinkButton, Section } from './Page.tsx';
import { programmeAreaPath } from './paths.ts';

export function ProgrammeAreaSection({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadProgrammeArea, programmeId);
  const written = state.status === 'ready' && state.value.words !== '';
  return (
    <Section
      title="Where it funds"
      action={
        written && <LinkButton to={programmeAreaPath(programmeId)}>Edit where it funds</LinkButton>
      }
    >
      <WhenLoaded state={state} label="Loading where it funds" retry={retry}>
        {({ words, postcodes }) =>
          words === '' ? (
            <EmptyState
              title="No area set"
              headingLevel="h3"
              action={
                <LinkButton to={programmeAreaPath(programmeId)}>Say where it funds</LinkButton>
              }
            >
              <p>
                If the programme only funds some places, say which. Applicants can then check before
                they sign in.
              </p>
            </EmptyState>
          ) : (
            <SummaryList
              items={[
                { term: 'Applicants read', value: words },
                {
                  term: 'Postcodes',
                  value:
                    postcodes.length === 0 ? (
                      <span className="text-muted">
                        None listed, so nobody is asked for theirs.
                      </span>
                    ) : (
                      postcodes.join(', ')
                    ),
                },
              ]}
            />
          )
        }
      </WhenLoaded>
    </Section>
  );
}
