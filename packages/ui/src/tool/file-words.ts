// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words of a file a person chose. A spreadsheet on Windows saves "CSV"
// in Windows-1252 and "Unicode text" in UTF-16, so a file that is not UTF-8
// is read as the one it is: a name keeps its accents and an amount its pound
// sign, whichever way the file was saved.

const decode = (label: string, bytes: Uint8Array): string => new TextDecoder(label).decode(bytes);

/** A file's words, whichever of the usual ways a spreadsheet saved them. */
export async function fileWords(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return decode('utf-16le', bytes);
  if (first === 0xfe && second === 0xff) return decode('utf-16be', bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return decode('windows-1252', bytes);
  }
}
