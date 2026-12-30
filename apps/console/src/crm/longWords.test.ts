// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A table cell that caps its width and wraps its text also has to break a
// word longer than the cap. Without that, an organisation, form or mailing
// name with one long unbroken word runs across the columns beside it.

import { describe, expect, it } from 'vitest';

const screens = {
  ...import.meta.glob<string>('../../../../modules/crm/src/console/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  }),
  ...import.meta.glob<string>('../../../../modules/forms/src/console/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  }),
  ...import.meta.glob<string>('../../../../modules/engage/src/console/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  }),
  ...import.meta.glob<string>('../../../../modules/insight/src/console/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  }),
  ...import.meta.glob<string>('../../../../modules/privacy/src/console/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  }),
};

/** A class string, in quotes, that wraps its text. */
const WRAPPING = /(['"`])[^'"`\n]*\bwhitespace-normal\b[^'"`\n]*\1/g;

describe('the CRM, forms, communications, reporting and data protection screens', () => {
  it('break a long unbroken word in every cell that caps its width', () => {
    const files = Object.entries(screens).filter(([file]) => !file.endsWith('.test.tsx'));
    // An empty search would pass the check below.
    for (const known of [
      '/crm/src/console/lists/ListsPage.tsx',
      '/forms/src/console/list/FormsListPage.tsx',
      '/engage/src/console/MailingsPage.tsx',
      '/insight/src/console/reports/ReportListPage.tsx',
      '/privacy/src/console/processing/ProcessingPage.tsx',
    ]) {
      expect(files.some(([file]) => file.endsWith(known))).toBe(true);
    }
    const unbroken: string[] = [];
    for (const [file, source] of files) {
      for (const [classes] of source.matchAll(WRAPPING)) {
        if (
          /\bmax-w-/.test(classes) &&
          !/\b(wrap-anywhere|break-all|break-words)\b/.test(classes)
        ) {
          unbroken.push(`${file}: ${classes}`);
        }
      }
    }
    expect(unbroken).toEqual([]);
  });
});
