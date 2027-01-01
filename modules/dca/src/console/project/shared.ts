// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Project } from '../../contracts/index.ts';
import type { FormChoices } from '../loaders.ts';

/** What each part of a project's page is given. */
export interface PartProps {
  project: Project;
  offered: FormChoices;
  /** Whether this member may change it, which nobody may once it is closed. */
  editable: boolean;
  /** Shows the project as saved, and says what was done. */
  onSaved: (project: Project, said: string) => void;
  /** Shows the project as it is now, after a save was refused because it had changed. */
  onRead: (project: Project) => void;
}
