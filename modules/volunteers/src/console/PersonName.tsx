// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import type { Person } from '../contracts/index.ts';
import { volunteerPath } from './paths.ts';

/** A person's name in words, whether or not their record still has one. */
export const nameOf = (person: Person): string => person.name ?? 'No name on record';

/** A volunteer's name, linked to their page, with a note when they are no longer on record. */
export function VolunteerLink({ volunteerId, person }: { volunteerId: string; person: Person }) {
  return (
    <span className="flex flex-col">
      <Link to={volunteerPath(volunteerId)}>{nameOf(person)}</Link>
      {!person.current && <span className="text-sm text-muted">No longer on record</span>}
    </span>
  );
}
