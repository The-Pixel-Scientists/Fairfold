// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The services cases belong to: who takes in new ones, how long people
// should wait, and how long a closed case is kept.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  Notice,
  RadioGroup,
  Tag,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  appointmentReminderEmail,
  createCaseService,
  formBoxes,
  getCaseSetUpChoices,
  listCaseServices,
  MAX_REMINDER_DAYS,
  noFormFields,
  updateCaseService,
} from '../../contracts/index.ts';
import type {
  CaseService,
  FormBox,
  FormFields,
  OpensTo,
  SetUpChoices,
} from '../../contracts/index.ts';
import { lastField, naming, wholeOrNull } from '../forms.ts';
import { FormDialog, LongBox, None, RowButton, SelectBox, TextBox } from '../Page.tsx';
import { SERVICES_PATH } from '../paths.ts';
import { counted, daysBefore } from '../words.ts';
import { SetUp } from './SetUp.tsx';

async function loadServices() {
  const [{ services }, choices] = await Promise.all([
    call(listCaseServices, {}),
    call(getCaseSetUpChoices, {}),
  ]);
  return { services, choices };
}

const boxWords: Readonly<Record<FormBox, string>> = {
  givenName: 'First name',
  familyName: 'Family name',
  email: 'Email',
  phone: 'Phone',
  reason: 'Why they were referred',
  referrer: 'Who referred them',
};

const days = [
  {
    id: 'waitDays',
    label: 'Longest wait to start, in days',
    hint: 'A referral or someone waiting shows as late after this.',
  },
  {
    id: 'contactDays',
    label: 'Longest without contact, in days',
    hint: 'An open case shows as late after this.',
  },
  {
    id: 'reviewDays',
    label: 'Days until the first review',
    hint: 'Counted from the day they start. Staff can change it on a case.',
  },
  {
    id: 'keepMonths',
    label: 'Months a closed case is kept',
    hint: 'Then the person is erased from it. Check this against your retention policy.',
  },
] as const;

const FIELDS = [
  'name',
  'description',
  'opensTo',
  'intakeTeamId',
  ...days.map(({ id }) => id),
  'reminderDays',
  'frameworkId',
  'formId',
  ...formBoxes,
];

/** The email itself, so that whoever turns it on has read it. */
function ReminderPreview() {
  const { subject, text } = appointmentReminderEmail({
    day: 'Tuesday 2 March 2027',
    time: '2pm',
  });
  return (
    <div className="flex flex-col gap-3 border-l-2 border-divider pl-4">
      <p className="font-medium text-ink">What they are sent</p>
      <div className="flex flex-col gap-2 text-ink">
        <p>{`Subject: ${subject}`}</p>
        <p className="whitespace-pre-line">{text}</p>
      </div>
      <p className="text-sm text-muted">
        The words cannot be changed, because somebody else may read them. Check the name and address
        your emails come from too: if they give the service away, leave reminders off.
      </p>
    </div>
  );
}

const withKept = (
  options: readonly { id: string; name: string | null }[],
  kept: { id: string; name: string | null } | null,
) =>
  (kept === null || options.some(({ id }) => id === kept.id) ? options : [kept, ...options]).map(
    ({ id, name }) => ({ value: id, label: name ?? 'No longer there' }),
  );

function ServiceDialog({
  service,
  choices,
  onSaved,
  onClose,
}: {
  service: CaseService | null;
  choices: SetUpChoices;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(service?.name ?? '');
  const [description, setDescription] = useState(service?.description ?? '');
  const [opensTo, setOpensTo] = useState<OpensTo>(service?.opensTo ?? 'people_on_it');
  const [intakeTeamId, setIntakeTeamId] = useState(service?.intakeTeam?.id ?? '');
  const [numbers, setNumbers] = useState({
    waitDays: String(service?.waitDays ?? 28),
    contactDays: String(service?.contactDays ?? 28),
    reviewDays: String(service?.reviewDays ?? 90),
    keepMonths: String(service?.keepMonths ?? 84),
  });
  const [reminderDays, setReminderDays] = useState(String(service?.reminderDays ?? ''));
  const [frameworkId, setFrameworkId] = useState(service?.framework?.id ?? '');
  const [formId, setFormId] = useState(service?.form?.id ?? '');
  const [fields, setFields] = useState<FormFields>(service?.formFields ?? noFormFields);
  const [inUse, setInUse] = useState(service?.inUse ?? true);
  const questions = choices.forms.find(({ id }) => id === formId)?.questions ?? [];
  const opened = useOpened(service);
  const form = useSubmit(
    FIELDS,
    naming(lastField, async () => {
      const body = {
        name,
        description,
        opensTo,
        intakeTeamId: intakeTeamId === '' ? null : intakeTeamId,
        waitDays: wholeOrNull(numbers.waitDays) ?? Number.NaN,
        contactDays: wholeOrNull(numbers.contactDays) ?? Number.NaN,
        reviewDays: wholeOrNull(numbers.reviewDays) ?? Number.NaN,
        keepMonths: wholeOrNull(numbers.keepMonths) ?? Number.NaN,
        reminderDays: reminderDays === '' ? null : Number(reminderDays),
        frameworkId: frameworkId === '' ? null : frameworkId,
        formId: formId === '' ? null : formId,
        formFields: formId === '' ? noFormFields : fields,
        inUse,
      };
      if (service === null) await call(createCaseService, { body });
      else {
        await opened((options) =>
          call(updateCaseService, { params: { serviceId: service.id }, body }, options),
        );
      }
      onSaved();
    }),
  );
  return (
    <FormDialog
      title={service === null ? 'Add a service' : `Change ${service.name}`}
      submit={service === null ? 'Add service' : 'Save service'}
      form={form}
      onClose={onClose}
    >
      <TextBox
        id="name"
        label="Name"
        value={name}
        error={form.errorFor('name')}
        onChange={setName}
      />
      <LongBox
        id="description"
        label="What it does and who for"
        optional
        rows={3}
        value={description}
        error={form.errorFor('description')}
        onChange={setDescription}
      />
      <RadioGroup
        id="opensTo"
        name="opensTo"
        legend="Who can open a new case"
        value={opensTo}
        onValueChange={(next) => {
          setOpensTo(next as OpensTo);
        }}
        options={[
          {
            value: 'people_on_it',
            label: 'Only the people and teams on it',
            hint: 'Right for almost every service. A role on its own opens nothing.',
          },
          {
            value: 'everyone',
            label: 'Everyone whose role works on cases',
            hint: 'Right only where a small team shares all of its cases.',
          },
        ]}
        error={form.errorFor('opensTo')}
      />
      <SelectBox
        id="intakeTeamId"
        label="Team that takes in new cases"
        hint="They are put on every new case. Make teams on the Team page."
        optional={opensTo === 'everyone'}
        value={intakeTeamId}
        none={opensTo === 'everyone' ? 'No team' : 'Choose a team'}
        options={
          service !== null &&
          service.intakeTeam !== null &&
          !choices.teams.some(({ id }) => id === service.intakeTeam?.id)
            ? withKept(choices.teams, service.intakeTeam)
            : choices.teams.map(({ id, name: team, count }) => ({
                value: id,
                label: `${team ?? 'A team'} (${counted(count, 'person', 'people')})`,
              }))
        }
        error={form.errorFor('intakeTeamId')}
        onChange={setIntakeTeamId}
      />
      <div className="grid items-end gap-4 sm:grid-cols-2">
        {days.map(({ id, label, hint }) => (
          <TextBox
            key={id}
            id={id}
            label={label}
            hint={hint}
            inputMode="numeric"
            value={numbers[id]}
            error={form.errorFor(id)}
            onChange={(value) => {
              setNumbers((now) => ({ ...now, [id]: value }));
            }}
          />
        ))}
      </div>
      <SelectBox
        id="reminderDays"
        label="Appointment reminders by email"
        hint="Sent only to people who agreed, which staff record with their email address."
        value={reminderDays}
        none="Send none"
        options={Array.from({ length: MAX_REMINDER_DAYS }, (_, index) => ({
          value: String(index + 1),
          label: `Send ${daysBefore(index + 1)}`,
        }))}
        error={form.errorFor('reminderDays')}
        onChange={setReminderDays}
      />
      {reminderDays !== '' && <ReminderPreview />}
      <SelectBox
        id="frameworkId"
        label="Outcomes to close against"
        hint="From Impact. Whoever closes a case says how far each one was reached."
        optional
        value={frameworkId}
        none="None"
        options={withKept(choices.frameworks, service?.framework ?? null)}
        error={form.errorFor('frameworkId')}
        onChange={setFrameworkId}
      />
      <SelectBox
        id="formId"
        label="Form that brings in referrals"
        hint="From Forms. Each response waits for someone to check it; none becomes a case by itself."
        optional
        value={formId}
        none="None"
        options={withKept(choices.forms, service?.form ?? null)}
        error={form.errorFor('formId')}
        onChange={(next) => {
          setFormId(next);
          setFields(next === service?.form?.id ? service.formFields : noFormFields);
        }}
      />
      {questions.length > 0 && (
        <fieldset className="flex flex-col gap-4 border-l-2 border-divider pl-4">
          <legend className="pb-2 font-medium text-ink">Which answer fills which box</legend>
          <div className="grid items-end gap-4 sm:grid-cols-2">
            {formBoxes.map((box) => (
              <SelectBox
                key={box}
                id={box}
                label={boxWords[box]}
                value={fields[box] ?? ''}
                none="Leave it empty"
                options={questions.map(({ id, label }) => ({ value: id, label }))}
                error={form.errorFor(box)}
                onChange={(question) => {
                  setFields((now) => ({ ...now, [box]: question === '' ? null : question }));
                }}
              />
            ))}
          </div>
        </fieldset>
      )}
      {service !== null && (
        <div>
          <Checkbox
            label="In use: new referrals can choose it"
            checked={inUse}
            onCheckedChange={setInUse}
          />
        </div>
      )}
    </FormDialog>
  );
}

function Services() {
  const { state, retry } = useLoad(loadServices);
  const [asked, setAsked] = useState<{ service: CaseService | null } | null>(null);
  const columns: readonly Column<CaseService>[] = [
    {
      key: 'name',
      header: 'Service',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-40 flex-wrap items-center gap-2 wrap-anywhere whitespace-normal">
          {row.name}
          {!row.inUse && <Tag>Put away</Tag>}
          {row.form !== null && (
            <span className="basis-full text-sm font-normal text-muted">
              {`Referrals from “${row.form.name ?? 'a form that has gone'}”`}
            </span>
          )}
          {row.reminderDays !== null && (
            <span className="basis-full text-sm font-normal text-muted">
              {`Emails reminders ${daysBefore(row.reminderDays)}`}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'opens',
      header: 'New cases open to',
      cell: (row) => (row.opensTo === 'everyone' ? 'Everyone on cases' : 'People on them'),
    },
    {
      key: 'team',
      header: 'Taken in by',
      cell: (row) =>
        row.intakeTeam === null ? (
          <None said="No team" />
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            {row.intakeTeam.name ?? 'A team that has gone'}
            {row.intakeCount === 0 && <Tag tone="warning">Nobody in it</Tag>}
          </span>
        ),
    },
    {
      key: 'wait',
      header: 'Longest wait',
      cell: (row) => counted(row.waitDays, 'day', 'days'),
    },
    {
      key: 'keep',
      header: 'Kept once closed',
      cell: (row) => counted(row.keepMonths, 'month', 'months'),
    },
    {
      key: 'change',
      header: 'Change',
      cell: (row) => (
        <RowButton
          label="Change"
          target={row.name}
          onClick={() => {
            setAsked({ service: row });
          }}
        />
      ),
    },
  ];
  const add = (
    <Button
      variant="primary"
      onClick={() => {
        setAsked({ service: null });
      }}
    >
      Add a service
    </Button>
  );
  return (
    <WhenLoaded state={state} label="Loading services" retry={retry}>
      {({ services, choices }) => {
        const stuck = services.filter(
          (service) =>
            service.inUse && service.opensTo === 'people_on_it' && service.intakeCount === 0,
        );
        return (
          <>
            {stuck.length > 0 && (
              <Notice
                tone="warning"
                title={`Nobody takes in new cases for ${stuck.map(({ name }) => name).join(', ')}`}
              >
                <p>
                  Referrals are refused until the team has someone in it. Add them on the Team page,
                  or choose another team here.
                </p>
              </Notice>
            )}
            {services.length === 0 ? (
              <EmptyState title="No services yet" action={add}>
                <p>
                  A referral needs a service to go to. Make a team on the Team page first, for the
                  people who will take new cases in.
                </p>
              </EmptyState>
            ) : (
              <>
                <div>{add}</div>
                <DataTable
                  caption="Services"
                  captionHidden
                  columns={columns}
                  rows={services}
                  rowKey={(row) => row.id}
                />
              </>
            )}
            {asked !== null && (
              <ServiceDialog
                service={asked.service}
                choices={choices}
                onSaved={() => {
                  setAsked(null);
                  retry();
                }}
                onClose={() => {
                  setAsked(null);
                }}
              />
            )}
          </>
        );
      }}
    </WhenLoaded>
  );
}

export default function ServicesPage() {
  return (
    <SetUp
      at={SERVICES_PATH}
      description="Each kind of help you give: who takes new cases in, how long is too long to wait, and how long a case is kept."
    >
      <Services />
    </SetUp>
  );
}
