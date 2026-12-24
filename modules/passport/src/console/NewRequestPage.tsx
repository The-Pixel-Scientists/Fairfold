// SPDX-License-Identifier: AGPL-3.0-or-later

import { idSchema } from '@pixel-scientists/domain';
import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DateInput,
  ErrorSummary,
  FormField,
  Input,
  PageHeader,
  Panel,
  Select,
  useLeaveGuard,
  useLoad,
  useLocation,
  useNavigate,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useEffect, useState } from 'react';

import { makeRequest, passportMessages } from '../contracts/index.ts';
import type { RequestTemplate } from '../contracts/index.ts';
import { AskedFields, asksNothing } from './Asked.tsx';
import type { Asked } from './Asked.tsx';
import { loadTemplates } from './loaders.ts';
import { Gate, LinkButton } from './Page.tsx';
import { PASSPORT_PATH, REQUESTS_PATH, requestPath } from './paths.ts';
import { OrganisationField } from './OrganisationField.tsx';
import { naming, topField } from './problems.ts';
import { refuse } from './refuse.ts';

const FIELDS = ['organisationId', 'purpose', 'sections', 'documents', 'closesOn'];

/** The organisation and application a link here names, if they look like ones. */
function useAbout(): { organisation: FoundPerson | null; applicationId: string | null } {
  const query = new URLSearchParams(useLocation().search);
  const id = idSchema.safeParse(query.get('organisation'));
  const application = idSchema.safeParse(query.get('application'));
  return {
    organisation: id.success
      ? { id: id.data, label: query.get('name') ?? 'The organisation you came from' }
      : null,
    applicationId: id.success && application.success ? application.data : null,
  };
}

function RequestForm({ templates }: { templates: readonly RequestTemplate[] }) {
  const navigate = useNavigate();
  const about = useAbout();
  const [organisation, setOrganisation] = useState(about.organisation);
  // An application belongs to the organisation the link named, and to no other.
  const applicationId =
    organisation !== null && organisation.id === about.organisation?.id
      ? about.applicationId
      : null;
  const [purpose, setPurpose] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [asked, setAsked] = useState<Asked>(asksNothing);
  const [closesOn, setClosesOn] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  useLeaveGuard(made === null && (purpose !== '' || asked !== asksNothing));

  // Leave once the guard has gone: it goes when the page draws again without it.
  useEffect(() => {
    if (made !== null) navigate(requestPath(made));
  }, [made, navigate]);

  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      if (organisation === null) {
        refuse([{ field: 'organisationId', message: passportMessages.organisation }]);
      }
      const { id } = await call(makeRequest, {
        body: {
          organisationId: organisation.id,
          applicationId,
          purpose,
          sections: [...asked.sections],
          documents: [...asked.documents],
          closesOn,
        },
      });
      setMade(id);
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="Who and why">
        <OrganisationField
          id="organisationId"
          label="Organisation"
          hint="Search the shared record by name. Choose from the results."
          organisation={organisation}
          onChange={setOrganisation}
          error={form.errorFor('organisationId')}
        />
        {applicationId !== null && (
          <p className="text-body text-ink">
            This is for the application you came from, and what comes back is kept with it.
          </p>
        )}
        <FormField
          id="purpose"
          label="What it is for"
          hint="The organisation reads this, such as Community Fund 2027, stage 2."
          error={form.errorFor('purpose')}
        >
          <Input
            value={purpose}
            autoComplete="off"
            onChange={(event) => {
              setPurpose(event.currentTarget.value);
            }}
          />
        </FormField>
        <DateInput
          legend="Last day to answer (optional)"
          id="closesOn"
          hint="Leave it empty for 14 days."
          error={form.errorFor('closesOn')}
          value={closesOn}
          onChange={setClosesOn}
        />
      </Panel>
      <Panel title="What to ask for">
        {templates.length > 0 && (
          <FormField
            id="template"
            label="Start from a question set"
            hint="Choosing one fills in the boxes below, which you can still change."
            optional
          >
            <Select
              value={templateId}
              onChange={(event) => {
                const id = event.currentTarget.value;
                setTemplateId(id);
                const template = templates.find((known) => known.id === id);
                if (template !== undefined) {
                  setAsked({ sections: template.sections, documents: template.documents });
                }
              }}
            >
              <option value="">None</option>
              {templates.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <AskedFields value={asked} onChange={setAsked} errorFor={form.errorFor} />
      </Panel>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Make the request
        </Button>
        <LinkButton to={REQUESTS_PATH}>Cancel</LinkButton>
      </div>
    </form>
  );
}

function Page() {
  const { state, retry } = useLoad(loadTemplates);
  return (
    <>
      <PageHeader
        title="Ask for a profile"
        description="Say what you need and why. Next you get a code to pass to the organisation, which chooses what to send."
        breadcrumbs={[
          { label: 'Organisation Profile', to: PASSPORT_PATH },
          { label: 'Profiles we asked for', to: REQUESTS_PATH },
          { label: 'Ask for a profile' },
        ]}
      />
      <WhenLoaded state={state} label="Loading question sets" retry={retry}>
        {({ templates }) => <RequestForm templates={templates} />}
      </WhenLoaded>
    </>
  );
}

export default function NewRequestPage() {
  return (
    <Gate permission="passport.requests.manage" title="Ask for a profile">
      <Page />
    </Gate>
  );
}
