// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An email as a file: .eml, the message as it travelled, or .msg, as Outlook
// for Windows saves one. Which it is comes from its bytes, never its name.

import { isCompoundFile } from './compound-file.ts';
import { parseMessage, type ParsedMessage } from './mime.ts';
import { parseOutlookMessage } from './outlook-message.ts';

/** Reads an email from its file. Throws UnreadableMessage when it is not one. */
export function readEmailFile(bytes: Uint8Array): ParsedMessage {
  return isCompoundFile(bytes) ? parseOutlookMessage(bytes) : parseMessage(withoutMark(bytes));
}

/** Some programs start a file with a byte order mark, or an mbox "From " line, before its headers. */
function withoutMark(bytes: Uint8Array): Uint8Array {
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const rest = bytes.subarray(start);
  if (!/^>?From /.test(Buffer.from(rest.subarray(0, 6)).toString('latin1'))) return rest;
  const line = rest.indexOf(0x0a);
  return line === -1 ? rest : rest.subarray(line + 1);
}
