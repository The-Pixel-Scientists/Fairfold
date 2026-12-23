// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a profile still needs, worked out on every read from what it holds.
// Nothing here is stored, so putting a thing right takes it off the list.
// Which documents count as needed is the organisation's own setting.

import {
  todoKinds,
  type DocumentKind,
  type OrganisationProfile,
  type Todo,
} from '../contracts/index.ts';
import { addMonths } from './context.ts';

/** How long a confirmed profile, or the last year's figures, stay fresh. */
const CONFIRM_MONTHS = 12;
const FIGURES_MONTHS = 21;

export interface WaitingShare {
  readonly id: string;
  readonly funder: string;
  readonly closesOn: string | null;
}

interface Held extends Omit<OrganisationProfile, 'todo' | 'ready'> {
  readonly kinds: readonly DocumentKind[];
  readonly waiting: readonly WaitingShare[];
}

/** The details a funder nearly always asks for. */
const needed = ['purpose', 'activities', 'email', 'addressLine1', 'postcode'] as const;

export function whatIsNeeded(
  held: Held,
  today: string,
): Pick<OrganisationProfile, 'todo' | 'ready'> {
  const { details } = held;
  if (details === null) return { todo: [], ready: { done: 0, of: 0 } };
  const todo: Todo[] = [];
  const add = (kind: Todo['kind'], rest: Partial<Omit<Todo, 'kind'>> = {}) =>
    todo.push({ kind, id: null, name: null, on: null, ...rest });

  for (const { id, funder, closesOn } of held.waiting) {
    add('share_waiting', { id, name: funder, on: closesOn });
  }
  const inUse = held.documents.filter(({ archived }) => !archived);
  for (const { id, title, expiresOn, state } of inUse) {
    if (state !== 'current') {
      add(state === 'run_out' ? 'document_run_out' : 'document_running_out', {
        id,
        name: title,
        on: expiresOn,
      });
    }
  }
  const wanted = held.kinds.filter((kind) => kind.needed && !kind.archived);
  const missing = wanted.filter(({ id }) => !inUse.some(({ kindId }) => kindId === id));
  for (const { id, name } of missing) add('document_missing', { id, name });
  const detailsMissing = needed.some((name) => details[name] === null);
  if (detailsMissing) add('details_missing');

  // Somebody whose record was erased has no name, so a funder could not be told who they are.
  const serving = held.people.filter(
    ({ endedOn, name }) => name !== null && (endedOn === null || endedOn >= today),
  );
  const mainContact = serving.some(({ isMainContact }) => isMainContact);
  const trustee = serving.some(({ isTrustee }) => isTrustee);
  if (!mainContact) add('no_main_contact');
  if (!trustee) add('no_trustee');

  const [latest] = held.years;
  if (latest === undefined) add('no_figures');
  else if (addMonths(latest.endedOn, FIGURES_MONTHS) < today) {
    add('figures_old', { on: latest.endedOn });
  }
  if (held.bankAccounts.length === 0) add('no_bank');
  const confirmedOn = details.confirmedAt?.slice(0, 10) ?? null;
  if (confirmedOn === null || addMonths(confirmedOn, CONFIRM_MONTHS) < today) {
    add('not_confirmed', { on: confirmedOn });
  }

  // A document that has run out is not one to send, so its kind counts as not done.
  const good = wanted.filter(({ id }) =>
    inUse.some(({ kindId, state }) => kindId === id && state !== 'run_out'),
  );
  const parts = [
    !detailsMissing,
    mainContact,
    trustee,
    latest !== undefined,
    held.bankAccounts.length > 0,
  ];
  todo.sort(
    (a, b) =>
      todoKinds.indexOf(a.kind) - todoKinds.indexOf(b.kind) ||
      (a.on ?? '9999').localeCompare(b.on ?? '9999'),
  );
  return {
    todo,
    ready: { done: parts.filter(Boolean).length + good.length, of: parts.length + wanted.length },
  };
}
