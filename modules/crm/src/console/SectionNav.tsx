// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useCan } from '@pixel-scientists/ui';

import { CHANGES_PATH } from './changes/api.ts';
import { EMAIL_LOGGING_PATH } from './emails/api.ts';
import {
  CRM_PATH,
  DUPLICATES_PATH,
  LISTS_PATH,
  SEGMENTS_PATH,
  START_IMPORT_PATH,
} from './paths.ts';

/** The crm section's pages, each only for members who may use it. */
export function SectionNav() {
  const records = useCan('crm.records.read');
  const duplicates = useCan('crm.duplicates.review');
  const imports = useCan('crm.imports.run');
  const changes = useCan('party.records.read');
  const logging = useCan('crm.mail_log.manage');
  return (
    <nav aria-label="Records sections">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
        {records && (
          <li>
            <Link to={CRM_PATH}>Records</Link>
          </li>
        )}
        {duplicates && (
          <li>
            <Link to={DUPLICATES_PATH}>Possible duplicates</Link>
          </li>
        )}
        {changes && (
          <li>
            <Link to={CHANGES_PATH}>Organisation changes</Link>
          </li>
        )}
        {records && (
          <li>
            <Link to={LISTS_PATH}>Lists</Link>
          </li>
        )}
        {records && (
          <li>
            <Link to={SEGMENTS_PATH}>Segments</Link>
          </li>
        )}
        {imports && (
          <li>
            <Link to={START_IMPORT_PATH}>Import records</Link>
          </li>
        )}
        {logging && (
          <li>
            <Link to={EMAIL_LOGGING_PATH}>Email logging</Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
