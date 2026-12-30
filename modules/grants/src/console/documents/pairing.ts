// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which manifest rows a chosen file is for (step 2 of a historic documents
// import). A row is found by the file's name as the manifest writes it. A
// manifest from an earlier system often has other capitals than the files on
// disk, which Windows and macOS take as the same name, so a file that no row
// names exactly goes to the rows that name it but for its capitals, where the
// manifest has only one such name.

const written = (name: string): string => name.normalize('NFC');
const whateverItsCapitals = (name: string): string => written(name).toLowerCase();

/** Finds the rows a file of a given name is for; none where the manifest does not name it. */
export function rowsByFileName<Row extends { readonly fileName: string }>(
  rows: readonly Row[],
): (name: string) => readonly Row[] {
  const exact = new Map<string, Row[]>();
  const alike = new Map<string, Row[]>();
  for (const row of rows) {
    for (const [byName, name] of [
      [exact, written(row.fileName)],
      [alike, whateverItsCapitals(row.fileName)],
    ] as const) {
      byName.set(name, [...(byName.get(name) ?? []), row]);
    }
  }
  return (name) => {
    const same = exact.get(written(name));
    if (same !== undefined) return same;
    const close = alike.get(whateverItsCapitals(name)) ?? [];
    // "Report.pdf" and "REPORT.pdf" in one manifest are two files: neither is guessed at.
    return new Set(close.map((row) => written(row.fileName))).size === 1 ? close : [];
  };
}

/** The file under the name its row gives it, which is the name the API checks it against. */
export const namedAs = (file: File, name: string): File =>
  written(file.name) === written(name)
    ? file
    : new File([file], name, { type: file.type, lastModified: file.lastModified });
