// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who can open the case, and whether it is kept to them. The names a team
// brings are written out, so nobody has to guess who "the intake team" is.

import { call } from '@pixel-scientists/domain/api';
import { restrictionReasons } from '@pixel-scientists/domain/platform';
import type { RestrictionReason } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  Notice,
  Panel,
  RadioGroup,
  Tag,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import { addToCase, eraseCaseClient, removeFromCase, restrictCase } from '../../contracts/index.ts';
import type { OnCase, OnCaseInput } from '../../contracts/index.ts';
import { lastField, naming } from '../forms.ts';
import { ConfirmDialog, FormDialog, nameOf, RowButton, SelectBox } from '../Page.tsx';
import { useStepUp } from '../useStepUp.tsx';
import { counted, formatMoment } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

const restrictionWords: Readonly<Record<RestrictionReason, string>> = {
  safeguarding: 'Safeguarding',
  legal: 'A legal matter',
  about_a_colleague: 'It is about someone who works here',
  conflict_of_interest: 'Someone here knows them',
  other: 'Another reason',
};

const kindWords = {
  assigned: { label: 'Working on it', tone: 'info' },
  named: { label: 'Can open it', tone: 'neutral' },
} as const;

const whoIs = (entry: OnCase) =>
  entry.team === null ? nameOf(entry.member) : (entry.team.name ?? 'A team that has gone');

function AddDialog({ record, choices, onChanged, onClose }: PartProps & { onClose: () => void }) {
  const [who, setWho] = useState('');
  const [kind, setKind] = useState<OnCaseInput['kind']>('assigned');
  const { members, teams } = choices.options;
  const form = useSubmit(
    ['memberId', 'kind'],
    naming(
      (field) => (lastField(field) === 'teamId' ? 'memberId' : lastField(field)),
      async () => {
        const [type, id = ''] = who.split(':');
        onChanged(
          await call(addToCase, {
            params: { caseId: record.id },
            body: {
              kind,
              memberId: type === 'member' ? id : null,
              teamId: type === 'team' ? id : null,
            },
          }),
        );
        onClose();
      },
    ),
  );
  return (
    <FormDialog
      title="Put someone on this case"
      description="They can read everything on it from the moment you add them. They are told only if they look."
      submit="Add them"
      form={form}
      onClose={onClose}
    >
      <SelectBox
        id="memberId"
        label="Person or team"
        value={who}
        none="Choose one"
        options={[
          ...teams.map(({ id, name }) => ({
            value: `team:${id}`,
            label: `${name ?? 'A team'} (a team)`,
          })),
          ...members.map(({ id, name }) => ({
            value: `member:${id}`,
            label: name ?? 'Not named yet',
          })),
        ]}
        error={form.errorFor('memberId')}
        onChange={setWho}
      />
      <RadioGroup
        name="kind"
        legend="What for"
        value={kind}
        onValueChange={(next) => {
          setKind(next as OnCaseInput['kind']);
        }}
        options={[
          {
            value: 'assigned',
            label: 'To work on it',
            hint: 'It goes in their caseload, and they are told when it is late.',
          },
          {
            value: 'named',
            label: 'To be able to open it',
            hint: 'Such as a manager, or someone covering.',
          },
        ]}
      />
    </FormDialog>
  );
}

function RestrictDialog({ record, onChanged, onClose }: PartProps & { onClose: () => void }) {
  const stepUp = useStepUp();
  const [reason, setReason] = useState<RestrictionReason | ''>(record.restrictionReason ?? '');
  const lifting = record.restricted;
  const form = useSubmit(
    ['reason'],
    naming(lastField, async () => {
      const changed = await stepUp.run(() =>
        call(restrictCase, {
          params: { caseId: record.id },
          body: {
            restricted: !lifting,
            // An empty reason is refused by the contract, beside its question.
            reason: lifting && reason === '' ? 'other' : reason,
          },
        }),
      );
      if (changed === null) return;
      onChanged(changed);
      onClose();
    }),
  );
  return (
    <>
      <FormDialog
        title={
          lifting
            ? 'Let everyone who works on cases open this'
            : 'Keep this case to the people on it'
        }
        description={
          lifting
            ? 'Anyone whose role works on cases will be able to find it and read it, back to its first note.'
            : 'Nobody else will be able to find it, whatever their role. You are added to it, so that you can lift this later.'
        }
        submit={lifting ? 'Open it up' : 'Restrict it'}
        tone={lifting ? 'danger' : 'primary'}
        form={form}
        paused={stepUp.asking}
        onClose={onClose}
      >
        {!lifting && (
          <RadioGroup
            id="reason"
            name="reason"
            legend="Why"
            value={reason}
            onValueChange={(next) => {
              setReason(next as RestrictionReason);
            }}
            options={restrictionReasons.map((value) => ({
              value,
              label: restrictionWords[value],
            }))}
            error={form.errorFor('reason')}
          />
        )}
      </FormDialog>
      {stepUp.dialog}
    </>
  );
}

function EraseDialog({ record, onChanged, onClose }: PartProps & { onClose: () => void }) {
  const stepUp = useStepUp();
  const [sure, setSure] = useState(false);
  const others = record.client?.otherCases.length ?? 0;
  const form = useSubmit(
    ['confirm'],
    naming(lastField, async () => {
      const erased = await stepUp.run(() =>
        call(eraseCaseClient, {
          params: { caseId: record.id },
          body: { confirm: sure },
        }),
      );
      if (erased === null) return;
      onChanged(erased);
      onClose();
    }),
  );
  return (
    <>
      <FormDialog
        title={`Erase ${record.clientName}?`}
        description={`Everything about them goes from this case${others === 0 ? '' : ` and ${counted(others, 'other case', 'other cases')} of theirs`}: names, notes, plan, assessments and documents. It cannot be undone. Dates, the service and how it ended are kept for the figures.`}
        submit="Erase them"
        tone="danger"
        form={form}
        paused={stepUp.asking}
        onClose={onClose}
      >
        <div className="flex flex-col gap-1">
          <Checkbox
            id="confirm"
            label="I have checked that nothing in law means we must keep this"
            checked={sure}
            onCheckedChange={setSure}
          />
          {form.errorFor('confirm') !== undefined && (
            <p className="font-medium text-danger">{form.errorFor('confirm')}</p>
          )}
        </div>
      </FormDialog>
      {stepUp.dialog}
    </>
  );
}

export function People(part: PartProps) {
  const { record, onChanged, reload } = part;
  const zone = useTenantTimeZone();
  const [asked, setAsked] = useState<'add' | 'restrict' | 'erase' | null>(null);
  const [removing, setRemoving] = useState<OnCase | null>(null);
  const close = () => {
    setAsked(null);
  };
  /** From working on it to only being able to open it, or the other way. */
  const change = async (entry: OnCase) => {
    onChanged(
      await call(addToCase, {
        params: { caseId: record.id },
        body: {
          kind: entry.kind === 'assigned' ? 'named' : 'assigned',
          memberId: entry.member?.id ?? null,
          teamId: entry.team?.id ?? null,
        },
      }),
    );
  };
  const [changing, setChanging] = useState<OnCase | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <Notice
        icon="lock"
        title={
          record.restricted
            ? 'Only the people and teams below can open this case'
            : 'Everyone whose role works on cases can open this case'
        }
        action={
          record.can.restrict && (
            <Button
              onClick={() => {
                setAsked('restrict');
              }}
            >
              {record.restricted ? 'Lift the restriction' : 'Restrict this case'}
            </Button>
          )
        }
      >
        <p>
          {record.restricted
            ? `${record.restrictionReason === null ? 'The service keeps its cases this way.' : `Reason: ${restrictionWords[record.restrictionReason].toLowerCase()}.`} A safeguarding lead can open it for an hour in an emergency, and someone checks why.`
            : 'The people below are those looking after it. Every reading is recorded in the history, whoever it is.'}
        </p>
      </Notice>
      <Panel
        title="People and teams on this case"
        actions={
          record.can.allocate && (
            <Button
              variant="primary"
              onClick={() => {
                setAsked('add');
              }}
            >
              Put someone on it
            </Button>
          )
        }
      >
        {record.on.length === 0 ? (
          <p className="text-body text-muted">Nobody is on it yet.</p>
        ) : (
          <ul role="list" className="flex flex-col divide-y divide-divider">
            {record.on.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-2 font-medium text-ink">
                    {whoIs(entry)}
                    <Tag tone={kindWords[entry.kind].tone}>{kindWords[entry.kind].label}</Tag>
                  </span>
                  <span className="text-sm text-muted">
                    {entry.team !== null &&
                      (entry.through.length === 0
                        ? 'Nobody is in this team. '
                        : `${entry.through.map((name) => name ?? 'someone not named yet').join(', ')}. `)}
                    {`Since ${formatMoment(entry.since, zone)}`}
                  </span>
                </span>
                {record.can.allocate && (
                  <span className="flex flex-wrap gap-1">
                    <RowButton
                      label={entry.kind === 'assigned' ? 'Take out of caseload' : 'Put in caseload'}
                      target={whoIs(entry)}
                      onClick={() => {
                        setChanging(entry);
                      }}
                    />
                    <RowButton
                      label="Take off"
                      target={whoIs(entry)}
                      onClick={() => {
                        setRemoving(entry);
                      }}
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {record.can.allocate && (
        <Panel title="Erase this person">
          <div className="flex flex-col items-start gap-3">
            <p className="max-w-prose text-body text-muted">
              When they ask you to, or when you should not have kept it. A closed case is erased by
              itself once the time its service sets has passed.
            </p>
            <Button
              variant="dangerOutline"
              onClick={() => {
                setAsked('erase');
              }}
            >
              Erase them
            </Button>
          </div>
        </Panel>
      )}
      {asked === 'add' && <AddDialog {...part} onClose={close} />}
      {asked === 'restrict' && <RestrictDialog {...part} onClose={close} />}
      {asked === 'erase' && <EraseDialog {...part} onClose={close} />}
      {changing !== null && (
        <ConfirmDialog
          title={
            changing.kind === 'assigned'
              ? `Take this out of the caseload of ${whoIs(changing)}?`
              : `Put this in the caseload of ${whoIs(changing)}?`
          }
          description="They can open the case either way."
          submit={changing.kind === 'assigned' ? 'Take it out' : 'Put it in'}
          tone="primary"
          action={async () => {
            await change(changing);
            setChanging(null);
          }}
          onClose={() => {
            setChanging(null);
          }}
        />
      )}
      {removing !== null && (
        <ConfirmDialog
          title={`Take ${whoIs(removing)} off this case?`}
          description={
            record.restricted
              ? 'They will no longer be able to open it, unless a team they are in is on it too.'
              : 'It is not restricted, so they can still open it if their role works on cases.'
          }
          submit="Take them off"
          action={async () => {
            await call(removeFromCase, {
              params: { caseId: record.id, accessId: removing.id },
            });
            await reload();
            setRemoving(null);
          }}
          onClose={() => {
            setRemoving(null);
          }}
        />
      )}
    </div>
  );
}
