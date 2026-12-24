// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { dataContractList, dataContractListSchema } from './data-contracts.ts';

describe('the data contracts', () => {
  it('list every slot, version, table and column with its class, from the registry alone', () => {
    const list = dataContractListSchema.parse(dataContractList());
    expect(list.contracts.map(({ module, version }) => [module, version])).toEqual([
      ['party', 1],
      ['grants', 1],
      ['crm', 1],
      ['assure', 1],
      ['forms', 1],
      ['privacy', 1],
      ['insight', null],
      ['impact', 1],
      ['finance', 1],
      ['governance', 1],
      ['engage', 1],
      ['connect', 1],
      ['dca', 1],
      ['funds', 1],
      ['people', 1],
      ['volunteers', 1],
      ['field', 1],
      ['finder', 1],
      ['fundraising', 1],
      ['cases', 1],
      ['membership', 1],
      ['atlas', 1],
      ['passport', 1],
    ]);
    const impact = list.contracts.find(({ module }) => module === 'impact');
    const result = impact?.tables.find(({ name }) => name === 'impact_result');
    expect(result?.columns.find(({ name }) => name === 'value')).toEqual({
      name: 'value',
      type: 'numeric',
      nullable: false,
      class: 'internal',
      sources: ['impact.result.value'],
    });
    const grants = list.contracts.find(({ module }) => module === 'grants');
    const programme = grants?.tables.find(({ name }) => name === 'programme');
    expect(programme?.columns.slice(0, 3)).toEqual([
      {
        name: 'id',
        type: 'uuid',
        nullable: false,
        class: 'internal',
        sources: ['grants.programme.id'],
      },
      { name: 'source_module', type: 'text', nullable: false, class: 'internal', sources: [] },
      {
        name: 'title',
        type: 'text',
        nullable: false,
        class: 'public',
        sources: ['grants.programme.title'],
      },
    ]);
  });
});
