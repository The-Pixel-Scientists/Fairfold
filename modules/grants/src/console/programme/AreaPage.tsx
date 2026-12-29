// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saying where a programme funds (ADR 0116): in words for applicants, and as
// the postcode areas or districts it covers, typed with commas between.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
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

import {
  MAX_AREA_WORDS,
  placesTyped,
  programmeAreaInputSchema,
  saveProgrammeArea,
} from '../../contracts/index.ts';
import type { ProgrammeArea } from '../../contracts/index.ts';
import { loadAreaPage } from './loaders.ts';
import { LinkButton, ManagePage, useParam } from './Page.tsx';
import { PROGRAMMES_PATH, programmePath } from './paths.ts';
import { naming, refuseUnless, topField } from './problems.ts';

const TITLE = 'Where it funds';
const FIELDS = ['words', 'postcodes'] as const;
const rank = (field: string) => (topField(field) === 'words' ? 0 : 1);

function AreaForm({ programmeId, found }: { programmeId: string; found: ProgrammeArea }) {
  const navigate = useNavigate();
  const [initial] = useState({ words: found.words, postcodes: found.postcodes.join(', ') });
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState(false);
  useLeaveGuard(!saved && JSON.stringify(draft) !== JSON.stringify(initial));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (saved) navigate(programmePath(programmeId));
  }, [saved, navigate, programmeId]);

  const opened = useOpened(found);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const body = { words: draft.words, postcodes: placesTyped(draft.postcodes) };
      refuseUnless(programmeAreaInputSchema, body, [], rank);
      await opened((options) =>
        call(saveProgrammeArea, { params: { programmeId }, body }, options),
      );
      setSaved(true);
    }),
  );

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="words"
        label="In words, for applicants"
        hint="For example: The North East of England. Leave it empty if you fund anywhere."
        error={form.errorFor('words')}
      >
        <Input
          maxLength={MAX_AREA_WORDS}
          value={draft.words}
          onChange={(change) => {
            setDraft({ ...draft, words: change.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="postcodes"
        label="Postcodes it covers (optional)"
        hint="The start of each postcode, with a comma between: NE, SR, DH1. NE covers every NE postcode, and DH1 only those that start DH1. Applicants can check theirs before they sign in."
        error={form.errorFor('postcodes')}
      >
        <Textarea
          rows={4}
          value={draft.postcodes}
          onChange={(change) => {
            setDraft({ ...draft, postcodes: change.currentTarget.value });
          }}
        />
      </FormField>
      <p className="max-w-prose text-body text-ink">
        This tells applicants whether to spend time on the form. It doesn’t stop anyone applying: to
        do that, add an eligibility question to the form.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save where it funds
        </Button>
        <LinkButton to={programmePath(programmeId)}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function AreaEditor({ programmeId }: { programmeId: string }) {
  const { state, retry } = useLoad(loadAreaPage, programmeId);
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
        description="Published with the programme’s open rounds, for anyone to read."
      />
      <WhenLoaded state={state} label="Loading where it funds" retry={retry}>
        {({ area }) => <AreaForm programmeId={programmeId} found={area} />}
      </WhenLoaded>
    </>
  );
}

export default function AreaPage() {
  return (
    <ManagePage title={TITLE}>
      <AreaEditor programmeId={useParam('programmeId')} />
    </ManagePage>
  );
}
