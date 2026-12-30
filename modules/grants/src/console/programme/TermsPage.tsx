// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writing a programme's standard agreement terms (#736).

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  FormField,
  PageHeader,
  Textarea,
  useLeaveGuard,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { programmeTermsInputSchema, saveProgrammeTerms } from '../../contracts/index.ts';
import type { ProgrammeTerms } from '../../contracts/index.ts';
import { loadTermsPage } from './loaders.ts';
import { LinkButton, ManagePage, useParam } from './Page.tsx';
import { PROGRAMMES_PATH, programmePath } from './paths.ts';
import { naming, refuseUnless, topField } from './problems.ts';

const TITLE = 'Standard agreement terms';
const FIELDS = ['terms'] as const;

function TermsForm({ programmeId, found }: { programmeId: string; found: ProgrammeTerms }) {
  const navigate = useNavigate();
  const [terms, setTerms] = useState(found.terms);
  const [saved, setSaved] = useState(false);
  useLeaveGuard(!saved && terms !== found.terms);

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (saved) navigate(programmePath(programmeId));
  }, [saved, navigate, programmeId]);

  const opened = useOpened(found);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const body = { terms };
      refuseUnless(programmeTermsInputSchema, body, [], () => 0);
      await opened((options) =>
        call(saveProgrammeTerms, { params: { programmeId }, body }, options),
      );
      setSaved(true);
    }),
  );

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="terms"
        label="Terms"
        hint="Leave out anything that differs from award to award, such as the amount. Whoever writes an agreement can add to these or change them. Leave it empty for no standard terms."
        error={form.errorFor('terms')}
      >
        <Textarea
          rows={16}
          value={terms}
          onChange={(change) => {
            setTerms(change.currentTarget.value);
          }}
        />
      </FormField>
      <p className="max-w-prose text-body text-ink">
        Agreements already written keep their own terms.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the standard terms
        </Button>
        <LinkButton to={programmePath(programmeId)}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function TermsEditor({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadTermsPage, programmeId);
  const programme = state.status === 'ready' ? state.value.programme : null;
  return (
    <>
      <PageHeader
        breadcrumbs={
          programme
            ? [
                { label: 'Programmes', to: PROGRAMMES_PATH },
                { label: programme.title, to: programmePath(programme.id) },
                { label: TITLE },
              ]
            : undefined
        }
        title={TITLE}
        description="What each new agreement for this programme’s awards starts from."
      />
      <WhenLoaded state={state} label="Loading the standard terms" retry={retry}>
        {({ terms }) => <TermsForm programmeId={programmeId} found={terms} />}
      </WhenLoaded>
    </>
  );
}

export default function TermsPage() {
  return (
    <ManagePage title={TITLE}>
      <TermsEditor programmeId={useParam('programmeId')} />
    </ManagePage>
  );
}
