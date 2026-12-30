// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's standard agreement terms, on its page (#736).

import { EmptyState, LongText, useLoad, WhenLoaded } from '@pixel-scientists/ui';

import { loadProgrammeTerms } from './loaders.ts';
import { LinkButton, Section } from './Page.tsx';
import { programmeTermsPath } from './paths.ts';

export function ProgrammeTermsSection({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadProgrammeTerms, programmeId);
  const written = state.status === 'ready' && state.value.terms !== '';
  return (
    <Section
      title="Standard agreement terms"
      action={
        written && <LinkButton to={programmeTermsPath(programmeId)}>Edit the terms</LinkButton>
      }
    >
      <WhenLoaded state={state} label="Loading the standard terms" retry={retry}>
        {({ terms }) =>
          terms === '' ? (
            <EmptyState
              title="No standard terms"
              headingLevel="h3"
              action={
                <LinkButton to={programmeTermsPath(programmeId)}>Write standard terms</LinkButton>
              }
            >
              <p>
                Write them once and each new agreement starts from them. You can change them for any
                award.
              </p>
            </EmptyState>
          ) : (
            <LongText lines={6} label="the standard terms">
              {terms}
            </LongText>
          )
        }
      </WhenLoaded>
    </Section>
  );
}
