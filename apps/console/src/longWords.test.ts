// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The same check as grants/longWords.test.ts, for the charity's tools, Case
// Management, Governance, Impact, Integrations and the Field App: a table
// cell that caps its width and wraps its text also breaks a word longer than
// the cap, so one long unbroken word in a name cannot run across the columns
// beside it.

import { describe, expect, it } from 'vitest';

const screens = import.meta.glob<string>(
  '../../../modules/{passport,finder,atlas,cases,governance,impact,connect,field}/src/console/**/*.tsx',
  { eager: true, query: '?raw', import: 'default' },
);

/** A class string, in quotes, that wraps its text. */
const WRAPPING = /(['"`])[^'"`\n]*\bwhitespace-normal\b[^'"`\n]*\1/g;

describe('the screens of the charity, casework, governance, impact and integration tools', () => {
  it('break a long unbroken word in every cell that caps its width', () => {
    const files = Object.entries(screens).filter(([file]) => !file.endsWith('.test.tsx'));
    // An empty search would pass the check below.
    for (const known of [
      '/passport/src/console/DocumentsPage.tsx',
      '/finder/src/console/parts.tsx',
      '/atlas/src/console/grantColumns.tsx',
      '/cases/src/console/CaseTable.tsx',
      '/governance/src/console/RegisterPage.tsx',
      '/impact/src/console/FrameworksPage.tsx',
      '/connect/src/console/ProposalsPage.tsx',
      '/field/src/console/SendsPage.tsx',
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
