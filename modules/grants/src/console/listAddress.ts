// SPDX-License-Identifier: AGPL-3.0-or-later

/** A list's address with its filters, leaving out what nobody chose. */
export function listAddress(
  path: string,
  filters: Readonly<Record<string, string | undefined>>,
): string {
  const chosen = Object.entries(filters).flatMap(([name, value]) =>
    value === undefined || value === '' ? [] : [[name, value]],
  );
  return chosen.length === 0 ? path : `${path}?${new URLSearchParams(chosen).toString()}`;
}
