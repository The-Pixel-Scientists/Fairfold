// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The roles an organisation wants volunteers for, for anyone, before signing
// in: `/volunteer`.

import { holdsWords } from '@pixel-scientists/domain/platform';
import { formatDay, listPublicVolunteerRoles } from '@pixel-scientists/volunteers/contracts';
import type {
  PublicVolunteerRole,
  PublicVolunteerRoleList,
} from '@pixel-scientists/volunteers/contracts';
import { EmptyState, FormField, Input, Link, buttonLook } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { Paragraphs } from '../apply/parts.tsx';
import { PublicRead } from '../browse/parts.tsx';
import { useFunderName } from '../funder.tsx';
import { PageIntro } from '../PageColumn.tsx';
import { useRead } from '../party/useRead.ts';
import { volunteerRolePath } from '../paths.ts';
import { useTenantSlug } from '../tenant.ts';
import { Card } from '../own/parts.tsx';
import { homeCrumb } from '../party/parts.tsx';

const TITLE = 'Volunteer';
const breadcrumbs = [homeCrumb, { label: TITLE }];

const NONE: PublicVolunteerRoleList = { intro: '', roles: [] };

/** Enough roles that looking through them all takes a while. */
const MANY = 8;

/** Matched as every search box matches (#725): either apostrophe or dash, with or without accents. */
const matches = (role: PublicVolunteerRole, wanted: string): boolean =>
  holdsWords(wanted, role.title, role.summary, role.place, role.commitment);

function Role({ role }: { role: PublicVolunteerRole }) {
  const facts = [
    { term: 'Where', words: role.place },
    { term: 'How much time', words: role.commitment },
    { term: 'Apply by', words: role.closesOn === null ? '' : formatDay(role.closesOn) },
  ].filter(({ words }) => words !== '');
  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
          {role.title}
        </h2>
        <p className="max-w-prose text-body text-ink">{role.summary}</p>
      </div>
      {facts.length > 0 && (
        <dl className="flex flex-col gap-2 sm:grid sm:grid-cols-2 sm:gap-x-6">
          {facts.map(({ term, words }) => (
            <div key={term} className="flex flex-col gap-0.5">
              <dt className="text-sm font-medium text-muted">{term}</dt>
              <dd className="text-body text-ink [overflow-wrap:anywhere]">{words}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="border-t border-divider pt-4">
        <Link to={volunteerRolePath(role.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Read more <span className="sr-only">about {role.title}</span>
        </Link>
      </div>
    </Card>
  );
}

function Roles({ roles }: { roles: readonly PublicVolunteerRole[] }) {
  const [search, setSearch] = useState('');
  const wanted = search.trim();
  const shown = wanted === '' ? roles : roles.filter((role) => matches(role, wanted));
  if (roles.length === 0) {
    return (
      <EmptyState title="No volunteer roles are open now">
        <p>New roles appear on this page as soon as they open.</p>
      </EmptyState>
    );
  }
  return (
    <>
      {roles.length > MANY && (
        <div className="flex max-w-prose flex-col gap-2">
          <FormField id="role-search" label="Find a role" hint="Such as a place or a kind of work.">
            <Input
              type="search"
              autoComplete="off"
              value={search}
              onChange={(event) => {
                setSearch(event.currentTarget.value);
              }}
            />
          </FormField>
          <p role="status" className="text-body text-muted">
            {wanted === ''
              ? `${String(roles.length)} roles`
              : `${String(shown.length)} of ${String(roles.length)} roles`}
          </p>
        </div>
      )}
      <ul role="list" className="flex flex-col gap-4">
        {shown.map((role) => (
          <Role key={role.id} role={role} />
        ))}
      </ul>
    </>
  );
}

/** The open roles, in the order the API sends them: soonest to close first. */
export default function OpenRolesPage() {
  const slug = useTenantSlug();
  const funder = useFunderName();
  const readRoles = useCallback(
    () => callApi(listPublicVolunteerRoles, { params: { slug } }, { anonymous: true }),
    [slug],
  );
  const { read, retry } = useRead(readRoles);
  return (
    <PublicRead title={TITLE} breadcrumbs={breadcrumbs} read={read} retry={retry} none={NONE}>
      {({ intro, roles }) => (
        <>
          <PageIntro title={TITLE} breadcrumbs={breadcrumbs}>
            {intro !== '' && <Paragraphs text={intro} />}
            {intro === '' && roles.length > 0 && (
              <p>
                These are the roles {funder ?? 'the organisation'} is looking for volunteers for
                now. Choose one to read about it first.
              </p>
            )}
          </PageIntro>
          <Roles roles={roles} />
        </>
      )}
    </PublicRead>
  );
}
