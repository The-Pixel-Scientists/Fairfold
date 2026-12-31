// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's roles (issue 90): what each one lets people do, changes to
// the shipped roles, and roles of the funder's own made from the same
// permissions. The administrator and data protection lead roles stay as
// shipped. Every change asks the person to confirm it is them.

import { formatNumber, permissions as catalogue } from '@pixel-scientists/domain/platform';
import type { Permission } from '@pixel-scientists/domain/platform';
import {
  changeShippedRole,
  createTeamRole,
  listTeamRoles,
  removeTeamRole,
  updateTeamRole,
} from '@pixel-scientists/domain/platform/team';
import type {
  ShippedRoleChange,
  TeamRole,
  TeamRolesAnswer,
} from '@pixel-scientists/domain/platform/team';
import {
  AccessAdvice,
  Button,
  CheckboxGroup,
  Dialog,
  Disclosure,
  EmptyState,
  ErrorSummary,
  FormField,
  Input,
  Link,
  PageHeader,
  PageHeading,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { CheckboxOption } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../../api.ts';
import { TEAM_PATH } from './paths.ts';
import { roleDescription, useRoleLabel } from './roleChoices.tsx';
import type { OwnRole } from './roleChoices.tsx';
import { useStepUp } from './useStepUp.tsx';

const loadRoles = () => callApi(listTeamRoles, {});

const permissionLabel = (permission: string): string =>
  Object.hasOwn(catalogue, permission)
    ? catalogue[permission as Permission].label
    : 'A permission that was removed';

const plural = (count: number, one: string, many: string) =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

type Open =
  | { kind: 'new' }
  | { kind: 'change'; role: TeamRole }
  | { kind: 'restore' | 'remove'; role: TeamRole };

interface Done {
  readonly message: string;
  readonly answer: (current: TeamRolesAnswer) => TeamRolesAnswer;
}

const replaced = (role: TeamRole) => (current: TeamRolesAnswer) => ({
  ...current,
  roles: current.roles.map((each) => (each.key === role.key ? role : each)),
});

function RolesView() {
  const { state, retry } = useLoad(loadRoles);
  const stepUp = useStepUp();
  const [changed, setChanged] = useState<TeamRolesAnswer | null>(null);
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState<Open | null>(null);

  const answer = changed ?? (state.status === 'ready' ? state.value : null);
  const own: OwnRole[] = useMemo(
    () =>
      (answer?.roles ?? [])
        .filter((role) => role.kind === 'own')
        .map(({ key, name, description }) => ({ key, name: name ?? key, description })),
    [answer],
  );
  const roleLabel = useRoleLabel(own);

  async function run(action: () => Promise<Done>): Promise<void> {
    const done = await stepUp.run(action);
    if (done === null || answer === null) return;
    setChanged(done.answer(answer));
    setMessage(done.message);
    setOpen(null);
  }

  const close = () => {
    setOpen(null);
  };
  const fixed = answer?.roles.filter((role) => role.kind === 'fixed') ?? [];
  const shipped =
    answer?.roles.filter((role) => role.kind === 'shipped' || role.kind === 'changed') ?? [];
  const owned = answer?.roles.filter((role) => role.kind === 'own') ?? [];

  const card = (role: TeamRole, actions: ReactNode) => (
    <li
      key={role.key}
      className="flex flex-col gap-2 border-t border-divider pt-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="font-semibold break-words text-ink">
          {roleLabel(role.key)}
          {role.kind === 'changed' && (
            <span className="ml-2 text-sm font-normal text-muted">
              (changed by your organisation)
            </span>
          )}
        </h3>
        {roleDescription(role.key, own) !== '' && (
          <p className="text-body break-words text-muted">{roleDescription(role.key, own)}</p>
        )}
        <Disclosure label={plural(role.permissions.length, 'permission', 'permissions')}>
          <ul className="text-body list-disc pl-6 text-muted">
            {role.permissions.map((permission) => (
              <li key={permission}>{permissionLabel(permission)}</li>
            ))}
          </ul>
        </Disclosure>
        <p className="text-sm text-muted">
          {role.holders === 0
            ? 'Nobody holds it.'
            : `${plural(role.holders, 'person holds it', 'people hold it')}, counting invitations.`}
        </p>
      </div>
      {actions !== null && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </li>
  );

  return (
    <>
      <PageHeader
        title="Roles"
        description="A role is a set of permissions. Change what a shipped role lets people do, or make roles of your own and give them to people on the Team page."
        {...(answer !== null && {
          actions: (
            <Button
              variant="primary"
              onClick={() => {
                setOpen({ kind: 'new' });
              }}
            >
              Make a role
            </Button>
          ),
        })}
      />
      <p>
        <Link to={TEAM_PATH}>Back to the team</Link>
      </p>
      <WhenLoaded state={state} label="Loading the roles" retry={retry}>
        {() =>
          answer === null ? null : (
            <>
              <SaidNotice>{message}</SaidNotice>

              <section aria-labelledby="own-roles" className="flex flex-col gap-3">
                <h2 id="own-roles" className="text-lg font-semibold tracking-tight text-ink">
                  Your own roles
                </h2>
                {owned.length === 0 ? (
                  <EmptyState
                    title="No roles of your own yet"
                    headingLevel="h3"
                    action={
                      <Button
                        onClick={() => {
                          setOpen({ kind: 'new' });
                        }}
                      >
                        Make a role
                      </Button>
                    }
                  >
                    <p>
                      Make a role when none of the shipped ones fits, such as a finance officer who
                      reads applications but does not score them.
                    </p>
                  </EmptyState>
                ) : (
                  <ul className="flex flex-col gap-4">
                    {owned.map((role) =>
                      card(
                        role,
                        <>
                          <Button
                            aria-label={`Change ${roleLabel(role.key)}`}
                            onClick={() => {
                              setOpen({ kind: 'change', role });
                            }}
                          >
                            Change
                          </Button>
                          <Button
                            aria-label={`Remove ${roleLabel(role.key)}`}
                            variant="dangerOutline"
                            onClick={() => {
                              setOpen({ kind: 'remove', role });
                            }}
                          >
                            Remove
                          </Button>
                        </>,
                      ),
                    )}
                  </ul>
                )}
              </section>

              <section aria-labelledby="shipped-roles" className="flex flex-col gap-3">
                <h2 id="shipped-roles" className="text-lg font-semibold tracking-tight text-ink">
                  Shipped roles
                </h2>
                <p className="text-body text-muted">
                  Fairfold comes with these. Rename them in Settings, under Wording.
                </p>
                <ul className="flex flex-col gap-4">
                  {shipped.map((role) =>
                    card(
                      role,
                      <>
                        <Button
                          aria-label={`Change ${roleLabel(role.key)}`}
                          onClick={() => {
                            setOpen({ kind: 'change', role });
                          }}
                        >
                          Change
                        </Button>
                        {role.kind === 'changed' && (
                          <Button
                            aria-label={`Put back as shipped ${roleLabel(role.key)}`}
                            onClick={() => {
                              setOpen({ kind: 'restore', role });
                            }}
                          >
                            Put back as shipped
                          </Button>
                        )}
                      </>,
                    ),
                  )}
                </ul>
              </section>

              <section aria-labelledby="fixed-roles" className="flex flex-col gap-3">
                <h2 id="fixed-roles" className="text-lg font-semibold tracking-tight text-ink">
                  Roles that stay as shipped
                </h2>
                <p className="text-body text-muted">
                  These keep the team and personal data safe, so nobody can change them.
                </p>
                <ul className="flex flex-col gap-4">{fixed.map((role) => card(role, null))}</ul>
              </section>

              {open?.kind === 'new' && (
                <RoleDialog
                  grantable={answer.grantable}
                  hidden={stepUp.asking}
                  onClose={close}
                  run={run}
                />
              )}
              {open?.kind === 'change' && (
                <RoleDialog
                  key={open.role.key}
                  role={open.role}
                  label={roleLabel(open.role.key)}
                  grantable={answer.grantable}
                  hidden={stepUp.asking}
                  onClose={close}
                  run={run}
                />
              )}
              {open?.kind === 'restore' && (
                <ConfirmRole
                  title={`Put ${roleLabel(open.role.key)} back as shipped?`}
                  description="It will give the permissions Fairfold ships it with. People who hold it get them at once."
                  submit="Put back as shipped"
                  hidden={stepUp.asking}
                  onClose={close}
                  act={() =>
                    run(async () => {
                      await callApi(removeTeamRole, { params: { roleId: open.role.id ?? '' } });
                      const after = await callApi(listTeamRoles, {});
                      return {
                        message: `${roleLabel(open.role.key)} is back as shipped.`,
                        answer: () => after,
                      };
                    })
                  }
                />
              )}
              {open?.kind === 'remove' && (
                <ConfirmRole
                  danger
                  title={`Remove ${roleLabel(open.role.key)}?`}
                  description="Nobody can be given it again. You can only remove a role nobody holds."
                  submit={`Remove ${roleLabel(open.role.key)}`}
                  hidden={stepUp.asking}
                  onClose={close}
                  act={() =>
                    run(async () => {
                      await callApi(removeTeamRole, { params: { roleId: open.role.id ?? '' } });
                      return {
                        message: `${roleLabel(open.role.key)} was removed.`,
                        answer: (current) => ({
                          ...current,
                          roles: current.roles.filter((each) => each.key !== open.role.key),
                        }),
                      };
                    })
                  }
                />
              )}
              {stepUp.dialog}
            </>
          )
        }
      </WhenLoaded>
    </>
  );
}

interface RoleDialogProps {
  /** The role to change; leave it out to make a new one. */
  role?: TeamRole;
  /** The role's name as the funder shows it. */
  label?: string;
  grantable: readonly string[];
  hidden: boolean;
  onClose: () => void;
  run: (action: () => Promise<Done>) => Promise<void>;
}

/** Makes a role of the funder's own, or changes one, or changes what a shipped role gives. */
function RoleDialog({ role, label, grantable, hidden, onClose, run }: RoleDialogProps) {
  const id = useId();
  const named = role === undefined || role.kind === 'own';
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [chosen, setChosen] = useState<string[]>(
    (role?.permissions ?? []).filter((permission) => grantable.includes(permission)),
  );
  const fields = named ? ['name', 'description', 'permissions'] : ['permissions'];
  const options: CheckboxOption[] = useMemo(
    () =>
      grantable.map((permission) => ({ value: permission, label: permissionLabel(permission) })),
    [grantable],
  );

  const opened = useOpened(role && { updatedAt: role.updatedAt ?? null });

  const form = useSubmit(fields, () =>
    run(async () => {
      const body = { name, description, permissions: chosen as Permission[] };
      if (role === undefined) {
        const made = await callApi(createTeamRole, { body });
        return {
          message: `${made.name ?? name.trim()} is ready to give to people on the Team page.`,
          answer: (current) => ({ ...current, roles: [...current.roles, made] }),
        };
      }
      if (role.kind === 'own' && role.id !== null) {
        const params = { roleId: role.id };
        const saved = await opened((options) => callApi(updateTeamRole, { params, body }, options));
        return {
          message: `${saved.name ?? name.trim()} was saved.`,
          answer: replaced(saved),
        };
      }
      const saved = await opened((options) =>
        callApi(
          changeShippedRole,
          {
            body: {
              key: role.key as ShippedRoleChange['key'],
              permissions: chosen as Permission[],
            },
          },
          options,
        ),
      );
      return { message: `${label ?? role.key} was saved.`, answer: replaced(saved) };
    }),
  );

  return (
    <Dialog
      open={!hidden}
      onOpenChange={(open) => {
        if (!open && !form.pending) onClose();
      }}
      title={role === undefined ? 'Make a role' : `Change ${label ?? ''}`}
      description={
        named
          ? 'Name the role and choose what it lets people do. Give it to people on the Team page.'
          : 'Choose what this role lets people do. Everyone who holds it gets the change at once.'
      }
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            aria-disabled={form.pending || undefined}
          >
            {role === undefined ? 'Make role' : 'Save role'}
          </Button>
        </>
      }
    >
      <form id={id} noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        {named && (
          <>
            <FormField label="Name" id="name" error={form.errorFor('name')}>
              <Input
                data-autofocus
                name="name"
                autoComplete="off"
                value={name}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                }}
              />
            </FormField>
            <FormField
              label="What it is for (optional)"
              id="description"
              hint="Shown beside the role when someone chooses roles for a person."
              error={form.errorFor('description')}
            >
              <Textarea
                name="description"
                rows={2}
                value={description}
                onChange={(event) => {
                  setDescription(event.currentTarget.value);
                }}
              />
            </FormField>
          </>
        )}
        <CheckboxGroup
          legend="Permissions"
          id="permissions"
          name="permissions"
          hint="Choose at least one."
          values={chosen}
          onValuesChange={setChosen}
          options={options}
          error={form.errorFor('permissions')}
        />
      </form>
    </Dialog>
  );
}

/** A confirmation with nothing to fill in. */
function ConfirmRole({
  title,
  description,
  submit,
  danger = false,
  hidden,
  onClose,
  act,
}: {
  title: string;
  description: string;
  submit: string;
  danger?: boolean;
  hidden: boolean;
  onClose: () => void;
  act: () => Promise<void>;
}) {
  const id = useId();
  const form = useSubmit([], act);
  return (
    <Dialog
      open={!hidden}
      onOpenChange={(open) => {
        if (!open && !form.pending) onClose();
      }}
      title={title}
      description={description}
      actions={
        <>
          <Button onClick={onClose} data-autofocus="">
            Cancel
          </Button>
          <Button
            type="submit"
            form={id}
            variant={danger ? 'danger' : 'primary'}
            aria-disabled={form.pending || undefined}
          >
            {submit}
          </Button>
        </>
      }
    >
      <form id={id} noValidate onSubmit={form.onSubmit}>
        {form.errors[0] !== undefined && (
          <p key={form.attempt} role="alert" className="text-body font-medium text-danger">
            {form.errors[0].message}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function Cannot() {
  return (
    <>
      <PageHeading>Roles</PageHeading>
      <EmptyState title="You cannot change roles">
        <AccessAdvice />
      </EmptyState>
    </>
  );
}

/** The funder's roles for its administrators: what each lets people do, and roles of its own. */
export default function RolesPage() {
  const allowed = useCan('platform.members.manage');
  return <div className="flex flex-col gap-stack">{allowed ? <RolesView /> : <Cannot />}</div>;
}
