// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ChoiceField,
  DateField,
  FormDialog,
  LoadingState,
  PartyField,
  refuse,
  TextField,
  useLoad,
  useSession,
  useSubmit,
  WhenLoaded,
  wholeOf,
  wordChoices,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { FoundParty } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { dcaMessages } from '../contracts/index.ts';
import type { Support } from '../contracts/index.ts';
import { loadGranteeGrants, loadSupportForm, saveSupport } from './loaders.ts';
import { personName } from './words.ts';

const FIELDS = [
  'granteeId',
  'grantId',
  'kindKey',
  'givenOn',
  'givenById',
  'minutes',
  'projectId',
  'note',
];

export interface SupportDialogProps {
  support: Support | null;
  /** Who and which grant it is about, where the page already knows. */
  about?: { grantee: FoundParty; grantId: string };
  onClose: () => void;
  onSaved: (support: Support) => void;
}

function Fields({
  loaded: { words, staff, projects },
  support,
  about,
  onClose,
  onSaved,
}: SupportDialogProps & { loaded: Awaited<ReturnType<typeof loadSupportForm>> }) {
  const today = useTenantToday();
  const kinds = wordChoices(words.supportKinds, support?.kind);
  const { state: session } = useSession();
  const me = session.status === 'ready' ? (session.session.activeMembership?.id ?? '') : '';
  const people = [
    ...staff,
    // Whoever gave it may have left since.
    ...(support === null || staff.some((each) => each.membershipId === support.givenBy.membershipId)
      ? []
      : [support.givenBy]),
  ];
  const [grantee, setGrantee] = useState<FoundParty | null>(
    support?.grantee ?? about?.grantee ?? null,
  );
  const [grantId, setGrantId] = useState(support?.grant?.id ?? about?.grantId ?? '');
  const [projectId, setProjectId] = useState(support?.project?.id ?? '');
  const [kindKey, setKindKey] = useState(support?.kind.key ?? kinds[0]?.value ?? '');
  const [givenOn, setGivenOn] = useState<string | null>(support?.givenOn ?? today);
  const [givenById, setGivenById] = useState(
    support?.givenBy.membershipId ?? (people.some((each) => each.membershipId === me) ? me : ''),
  );
  const [minutes, setMinutes] = useState(
    support === null || support.minutes === null ? '' : String(support.minutes),
  );
  const [note, setNote] = useState(support?.note ?? '');
  const { state } = useLoad(loadGranteeGrants, grantee?.id ?? '');
  const grants = state.status === 'ready' ? state.value.grants : [];
  const had = support?.project ?? null;
  const projectChoices = [
    ...projects.map((each) => ({ value: each.id, label: `${each.name} (${each.reference})` })),
    ...(had === null || projects.some((each) => each.id === had.id)
      ? []
      : [{ value: had.id, label: had.name }]),
  ];

  const opened = useOpened(support);
  const form = useSubmit(FIELDS, async () => {
    onSaved(
      await opened((options) =>
        saveSupport(
          support?.id ?? null,
          {
            granteeId: grantee?.id ?? refuse('granteeId', dcaMessages.grantee),
            grantId: grantId === '' ? null : grantId,
            projectId: projectId === '' ? null : projectId,
            kindKey,
            givenOn: givenOn ?? '',
            minutes: wholeOf('minutes', minutes, dcaMessages.minutes),
            givenById: givenById === '' ? refuse('givenById', dcaMessages.member) : givenById,
            note,
          },
          options,
        ),
      ),
    );
  });
  return (
    <FormDialog
      title={support === null ? 'Record help given' : 'Correct what was recorded'}
      submit={support === null ? 'Record help' : 'Save changes'}
      form={form}
      onClose={onClose}
    >
      {about === undefined && (
        <PartyField
          id="granteeId"
          label="Grantee"
          party={grantee}
          onChange={(party) => {
            setGrantee(party);
            setGrantId('');
          }}
          error={form.errorFor('granteeId')}
        />
      )}
      {about === undefined && grants.length > 0 && (
        <ChoiceField
          form={form}
          id="grantId"
          label="About which grant"
          optional
          value={grantId}
          onChange={setGrantId}
          options={grants.map((each) => ({ value: each.id, label: each.title }))}
          none="No one grant"
        />
      )}
      <ChoiceField
        form={form}
        id="kindKey"
        label="Kind of help"
        value={kindKey}
        onChange={setKindKey}
        options={kinds}
      />
      <DateField form={form} id="givenOn" label="Given on" value={givenOn} onChange={setGivenOn} />
      <ChoiceField
        form={form}
        id="givenById"
        label="Given by"
        value={givenById}
        onChange={setGivenById}
        options={people.map((each) => ({ value: each.membershipId, label: personName(each) }))}
        none="Choose someone"
      />
      <TextField
        form={form}
        id="minutes"
        label="Minutes it took"
        optional
        numeric
        className="max-w-24"
        value={minutes}
        onChange={setMinutes}
      />
      {projectChoices.length > 0 && (
        <ChoiceField
          form={form}
          id="projectId"
          label="Part of which project"
          optional
          value={projectId}
          onChange={setProjectId}
          options={projectChoices}
          none="No project"
        />
      )}
      <TextField
        form={form}
        id="note"
        label="What you did"
        hint="The grantee can ask to see this, so write it as you would say it to them."
        rows={4}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** Records help given to a grantee, or corrects it. */
export function SupportDialog(props: SupportDialogProps) {
  const { state, retry } = useLoad(loadSupportForm, '');
  if (state.status === 'loading') return <LoadingState label="Loading the form" />;
  return (
    <WhenLoaded state={state} label="Loading the form" retry={retry}>
      {(loaded) => <Fields {...props} loaded={loaded} />}
    </WhenLoaded>
  );
}
