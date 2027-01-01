// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the directory says about one membership, and whether it is in there
// at all. Nobody is until they choose to be.

import {
  MAX_INTERESTS,
  getMyMemberships,
  saveMyDirectoryEntry,
} from '@pixel-scientists/membership/contracts';
import type { MyMembership, MyMemberships } from '@pixel-scientists/membership/contracts';
import {
  Checkbox,
  CheckboxGroup,
  ErrorSummary,
  FormField,
  Input,
  NotFoundPage,
  RadioGroup,
  Textarea,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';

import { callApi } from '../api.ts';
import { SubmitButton } from '../auth/fields.tsx';
import { OwnScreen } from '../own/parts.tsx';
import { savedPath } from '../party/Saved.tsx';
import { useDraft } from '../party/drafts.ts';
import { useRead } from '../party/useRead.ts';
import { MY_MEMBERSHIP_PATH } from '../paths.ts';
import { MemberPage } from './parts.tsx';

const readMine = () => callApi(getMyMemberships, {});

type Entry = NonNullable<MyMembership['directory']>;

function EntryForm({
  membership,
  entry,
  all,
}: {
  membership: MyMembership;
  entry: Entry;
  all: MyMemberships;
}) {
  const navigate = useNavigate();
  const offered = new Set(all.interests.map(({ id }) => id));
  const { updatedAt, ...written } = entry;
  const draft = useDraft(
    `directory-entry:${membership.id}`,
    {
      ...written,
      // One the organisation has since taken off its list would be refused.
      interestIds: entry.interestIds.filter((id) => offered.has(id)),
    },
    updatedAt ?? '',
  );
  const opened = useOpened({ updatedAt: draft.openedOn === '' ? null : draft.openedOn });
  const { values } = draft;
  const set = (next: Partial<Entry>) => {
    draft.change({ ...values, ...next });
  };
  const organisation = membership.kind === 'organisation';
  const forAnyone = all.directoryFor === 'anyone';
  const readers = forAnyone ? 'Anyone, whether or not they are a member,' : 'Other members';
  const form = useSubmit(['about', 'place', 'link', 'interestIds'], async () => {
    await opened((options) =>
      callApi(
        saveMyDirectoryEntry,
        {
          params: { memberId: membership.id },
          // What this page has just told them about who can read it.
          body: { ...values, forAnyone },
        },
        options,
      ),
    );
    draft.discard();
    navigate(savedPath(MY_MEMBERSHIP_PATH, 'directory-entry'));
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <RadioGroup
        legend={
          organisation
            ? `Should ${membership.name ?? 'your organisation'} be in the directory?`
            : 'Do you want to be in the directory?'
        }
        name="shown"
        value={values.shown ? 'yes' : 'no'}
        onValueChange={(value) => {
          set({ shown: value === 'yes' });
        }}
        options={[
          {
            value: 'yes',
            label: 'Yes',
            hint: `${readers} can see the name, the grade and what you write here.`,
          },
          { value: 'no', label: 'No', hint: 'We keep what you write here, and show it to nobody.' },
        ]}
      />
      <FormField
        id="about"
        label={organisation ? 'What it does (optional)' : 'About you (optional)'}
        hint="Such as the work you do, and what other members could ask you about."
        error={form.errorFor('about')}
      >
        <Textarea
          rows={6}
          maxLength={1000}
          value={values.about}
          onChange={(event) => {
            set({ about: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="place"
        label="Where (optional)"
        hint="A town or an area. Leave out your address."
        error={form.errorFor('place')}
      >
        <Input
          autoComplete="off"
          maxLength={100}
          value={values.place}
          onChange={(event) => {
            set({ place: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id="link"
        label="A web page (optional)"
        hint="Such as your own site or a profile. It starts with https://."
        error={form.errorFor('link')}
      >
        <Input
          type="url"
          inputMode="url"
          autoComplete="off"
          maxLength={300}
          value={values.link}
          onChange={(event) => {
            set({ link: event.currentTarget.value });
          }}
        />
      </FormField>
      {all.interests.length > 0 && (
        <CheckboxGroup
          id="interestIds"
          legend="Interests (optional)"
          name="interestIds"
          hint={
            all.interests.length > MAX_INTERESTS
              ? `Choose up to ${String(MAX_INTERESTS)}.`
              : undefined
          }
          values={values.interestIds}
          onValuesChange={(interestIds) => {
            set({ interestIds });
          }}
          options={all.interests.map(({ id, name }) => ({ value: id, label: name }))}
          error={form.errorFor('interestIds')}
        />
      )}
      <Checkbox
        label={
          organisation
            ? "Show the organisation's email address too"
            : 'Show my email address too, so people can write to me'
        }
        checked={values.showEmail}
        onCheckedChange={(showEmail) => {
          set({ showEmail });
        }}
      />
      <SubmitButton pending={form.pending} label="Save" pendingLabel="Saving…" />
    </form>
  );
}

function YourEntry() {
  const { memberId = '' } = useParams();
  const { read, retry } = useRead(readMine);
  return (
    <MemberPage title="What the directory says" read={read} retry={retry}>
      {(all) => {
        const membership = all.memberships.find(({ id }) => id === memberId);
        const entry = membership?.directory ?? null;
        return membership === undefined || entry === null ? (
          <NotFoundPage />
        ) : (
          <EntryForm membership={membership} entry={entry} all={all} />
        );
      }}
    </MemberPage>
  );
}

export default function EntryPage() {
  return (
    <OwnScreen>
      <YourEntry />
    </OwnScreen>
  );
}
