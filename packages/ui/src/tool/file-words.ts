// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words of a file a person chose. A spreadsheet on Windows saves "CSV"
// in Windows-1252 and "Unicode text" in UTF-16, so a file that is not UTF-8
// is read as the one it is: a name keeps its accents and an amount its pound
// sign, whichever way the file was saved.

interface Read {
  readonly words: string;
  /** Whether the file is text saved another way than UTF-8, which the service does not take. */
  readonly rewrite: boolean;
}

function read(bytes: Uint8Array): Read {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) {
    return { words: new TextDecoder('utf-16le').decode(bytes), rewrite: true };
  }
  if (first === 0xfe && second === 0xff) {
    return { words: new TextDecoder('utf-16be').decode(bytes), rewrite: true };
  }
  try {
    return { words: new TextDecoder('utf-8', { fatal: true }).decode(bytes), rewrite: false };
  } catch {
    // Not all of it is UTF-8. A file that is UTF-8 but for a stray byte or two keeps its
    // letters, with a mark where each stray byte was; only a file with more bytes that are
    // not UTF-8 than letters that are was saved the way older Windows programs save text.
    const lenient = new TextDecoder('utf-8').decode(bytes);
    let letters = 0;
    let strays = 0;
    for (const letter of lenient) {
      if (letter === '\uFFFD') strays += 1;
      else if (letter > '\u007F') letters += 1;
    }
    if (letters > strays) return { words: lenient, rewrite: true };
    // A workbook or a picture has bytes no text file holds: it is left as it is, to be refused.
    return { words: new TextDecoder('windows-1252').decode(bytes), rewrite: !bytes.includes(0) };
  }
}

/**
 * A file's words, whichever of the usual ways a spreadsheet saved them. They
 * hold no NUL character: text has none, a file in UTF-16 that does not say so
 * has one beside every letter, and no record can keep one.
 */
export async function fileWords(file: Blob): Promise<string> {
  return read(new Uint8Array(await file.arrayBuffer())).words.replaceAll('\u0000', '');
}

/**
 * A file's words, and the file to send to the service, which takes text in
 * UTF-8 alone: the file itself, or the same words written again in UTF-8
 * under the same name where a spreadsheet saved them another way.
 */
export async function fileInUtf8(file: File): Promise<{ words: string; file: File }> {
  const { words, rewrite } = read(new Uint8Array(await file.arrayBuffer()));
  if (!rewrite) return { words, file };
  return { words, file: new File([words], file.name, { type: file.type || 'text/csv' }) };
}
