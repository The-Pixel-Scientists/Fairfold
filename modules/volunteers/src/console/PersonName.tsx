// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import type { Person } from '../contracts/index.ts';
import { volunteerPath } from './paths.ts';

/** A person's name in words, whether or not their record still has one. */
export const nameOf = (person: Person): string =>
  person.personId === null ? 'Someone no longer on record' : (person.name ?? 'No name on record');

/** A volunteer's name, linked to their page, with a note when they are no longer on record. */
export function VolunteerLink({ volunteerId, person }: { volunteerId: string; person: Person }) {
  // Their time was up and their record was cleared, so there is no page to open.
  if (person.personId === null) {
    return (
      <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
        {nameOf(person)}
      </span>
    );
  }
  return (
    <span className="flex max-w-64 min-w-32 flex-col wrap-anywhere whitespace-normal">
      <Link to={volunteerPath(volunteerId)}>{nameOf(person)}</Link>
      {!person.current && <span className="text-sm text-muted">No longer on record</span>}
    </span>
  );
}
