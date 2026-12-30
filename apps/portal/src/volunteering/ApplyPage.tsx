// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applying for one volunteering role. A role with a form asks its questions
// first, and the application follows by itself once they are sent.

import { applyToVolunteer, getApplyState } from '@pixel-scientists/volunteers/contracts';
import type { ApplyState } from '@pixel-scientists/volunteers/contracts';
import {
  ErrorSummary,
  FormField,
  Link,
  Textarea,
  buttonLook,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { callApi } from '../api.ts';
import { SubmitButton } from '../auth/fields.tsx';
import { PageColumn } from '../PageColumn.tsx';
import { savedPath } from '../party/Saved.tsx';
import { useDraft } from '../party/drafts.ts';
import { useRead } from '../party/useRead.ts';
import { VOLUNTEERING_PATH, VOLUNTEER_ROLES_PATH, volunteerRolePath } from '../paths.ts';
import { QuestionsFirst } from '../own/QuestionsFirst.tsx';
import { OwnScreen } from '../own/parts.tsx';
import { PortalBreadcrumbs } from '../PortalBreadcrumbs.tsx';
import { homeCrumb } from '../party/parts.tsx';
import { VolunteerPage } from './parts.tsx';

const TITLE = 'Apply to volunteer';
const SENT = savedPath(VOLUNTEERING_PATH, 'volunteer-applied');

/** A role with no form: say why, and apply. */
function MessageForm({ role }: { role: ApplyState }) {
  const navigate = useNavigate();
  const draft = useDraft(`volunteer-apply:${role.id}`, '');
  const form = useSubmit(['message'], async () => {
    await callApi(applyToVolunteer, {
      params: { roleId: role.id },
      body: { message: draft.values },
    });
    draft.discard();
    navigate(SENT);
  });
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="message"
        label="Why would you like to help? (optional)"
        hint="Tell us anything useful, such as when you are free or what you have done before."
        error={form.errorFor('message')}
      >
        <Textarea
          rows={6}
          maxLength={2000}
          value={draft.values}
          onChange={(event) => {
            draft.change(event.currentTarget.value);
          }}
        />
      </FormField>
      <SubmitButton pending={form.pending} label="Send application" pendingLabel="Sending…" />
    </form>
  );
}

function Apply() {
  const navigate = useNavigate();
  const { roleId = '' } = useParams();
  const readState = useCallback(() => callApi(getApplyState, { params: { roleId } }), [roleId]);
  const { read, retry } = useRead(readState);
  const role = read.status === 'ready' ? read.data : null;
  // A form brings its own heading, so the page's own is left out while it shows.
  if (role?.already === false && role.formId !== null) {
    return (
      <PageColumn>
        <PortalBreadcrumbs
          items={[
            homeCrumb,
            { label: 'Volunteer', to: VOLUNTEER_ROLES_PATH },
            { label: role.title, to: volunteerRolePath(role.id) },
            { label: 'Apply' },
          ]}
        />
        <QuestionsFirst
          about={role.title}
          formId={role.formId}
          answered={role.answered}
          apply={async () => {
            await callApi(applyToVolunteer, { params: { roleId: role.id }, body: { message: '' } });
            navigate(SENT);
          }}
        />
      </PageColumn>
    );
  }
  return (
    <VolunteerPage
      title={role === null ? TITLE : `Apply: ${role.title}`}
      read={read}
      retry={retry}
      missing={{
        text: 'This role is not taking applications any more.',
        to: VOLUNTEER_ROLES_PATH,
        link: 'See open roles',
      }}
    >
      {(state) =>
        state.already ? (
          <>
            <p className="max-w-prose text-lg text-ink">
              You have already applied for this role, or you volunteer in it.
            </p>
            <div>
              <Link to={VOLUNTEERING_PATH} {...buttonLook('primary', 'w-full sm:w-auto')}>
                See where you stand
              </Link>
            </div>
          </>
        ) : (
          <MessageForm role={state} />
        )
      }
    </VolunteerPage>
  );
}

export default function ApplyPage() {
  return (
    <OwnScreen>
      <Apply />
    </OwnScreen>
  );
}
