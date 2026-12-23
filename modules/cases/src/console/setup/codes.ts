// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A code for a new item of a list, made from its name. It is kept on every
 * case that uses the item, so it stays the same when the item is renamed.
 */
export function codeFor(label: string, taken: readonly string[]): string {
  const plain = label
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 34)
    .replace(/_+$/, '');
  const base = plain === '' ? 'item' : plain;
  if (!taken.includes(base)) return base;
  let number = 2;
  while (taken.includes(`${base}_${String(number)}`)) number += 1;
  return `${base}_${String(number)}`;
}
