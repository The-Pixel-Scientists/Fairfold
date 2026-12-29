// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The column lists in subject-data.ts copy the classification map, which a
// module may not import; this test keeps them in step: every funds table
// with a person on its subject path is listed, with every classified column
// and the sensitivity the map gives it.

import { classification, subjectPaths } from '@pixel-scientists/db/classification';
import { describe, expect, it } from 'vitest';

import { subjectTables } from './subject-data.ts';

describe('funds subject data', () => {
  it('lists every funds table the map reaches a donor through, as the map says', () => {
    const reached = Object.entries(subjectPaths).filter(
      ([table, path]) => table.startsWith('funds.') && path.kind !== 'none',
    );
    expect(Object.fromEntries(reached)).toEqual({
      'funds.fund': { kind: 'party', column: 'donor_party_id' },
      'funds.donor_view': { kind: 'party', column: 'donor_party_id' },
    });
    expect(Object.keys(subjectTables).sort()).toEqual(reached.map(([table]) => table).sort());
  });

  it.each(Object.entries(subjectTables))('%s keeps its columns in step', (table, columns) => {
    expect(
      Object.entries(classification[table] ?? {})
        .map(([column, { sensitivity }]) => [column, sensitivity])
        .sort(),
    ).toEqual([...columns].sort());
  });
});
