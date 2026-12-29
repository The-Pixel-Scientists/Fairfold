// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import { CHANGES_PATH } from './changes/api.ts';
import { EMAIL_LOGGING_PATH } from './emails/api.ts';
import {
  CRM_PATH,
  DUPLICATES_PATH,
  LISTS_PATH,
  RELATIONSHIPS_PATH,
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
  const sections = [
    { to: CRM_PATH, label: 'Records', shown: records },
    { to: RELATIONSHIPS_PATH, label: 'Relationships', shown: records },
    { to: DUPLICATES_PATH, label: 'Possible duplicates', shown: duplicates },
    { to: CHANGES_PATH, label: 'Organisation changes', shown: changes },
    { to: LISTS_PATH, label: 'Lists', shown: records },
    { to: SEGMENTS_PATH, label: 'Segments', shown: records },
    { to: START_IMPORT_PATH, label: 'Import records', shown: imports },
    { to: EMAIL_LOGGING_PATH, label: 'Email logging', shown: logging },
  ];
  return <SectionTabs label="Records sections" sections={sections.filter(({ shown }) => shown)} />;
}
