// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a mail program hands a web page when an email is dragged onto it.
// Classic Outlook on Windows and Thunderbird hand over the email as a file.
// The rest hand over a link or a name only they understand, so the page can
// tell which program it was and say how to get the file out of it.

/** A mail program that does not hand the email over. */
export type MailProgram = 'outlook' | 'apple' | 'gmail';

/** The names new Outlook and Outlook on the web give what is dragged from their list. */
const OUTLOOK = /^(?:multi)?mail(?:list|conversation)/;

/** What of a drag this reads: the page may not see the words of one before it is dropped. */
type Dragged = Pick<DataTransfer, 'types' | 'getData'>;

/** Whether a drag may be an email, from what the browser says of it on the way. */
export const mayBeEmail = ({ types }: Pick<DataTransfer, 'types'>): boolean =>
  types.some((type) => type === 'Files' || type === 'text/uri-list' || OUTLOOK.test(type));

/** Which program a drop with no file came from, or null for something that is not an email. */
export function programOf(dropped: Dragged): MailProgram | null {
  if (dropped.types.some((type) => OUTLOOK.test(type))) return 'outlook';
  const link = dropped.getData('text/uri-list').trim();
  if (/^message:/i.test(link)) return 'apple';
  if (/^https:\/\/mail\.google\.com\//i.test(link)) return 'gmail';
  return null;
}

/** Whether a file is one a mail program saves an email as. */
export const isEmailFile = ({ name }: Pick<File, 'name'>): boolean => /\.(?:eml|msg)$/i.test(name);

/** How to get an email out of each program as a file, for the ones that need it. */
export const programHelp: Readonly<Record<MailProgram, { name: string; how: string }>> = {
  outlook: {
    name: 'New Outlook, or Outlook on the web',
    how: 'Open the email, choose the three dots, then Save as or Download.',
  },
  gmail: {
    name: 'Gmail',
    how: 'Open the email, choose the three dots beside Reply, then Download message.',
  },
  apple: {
    name: 'Mail on a Mac',
    how: 'Drag the email onto your desktop first.',
  },
};

/** What to say when an email was dropped and only a link to it came. */
export const notHandedOver = (program: MailProgram): string =>
  `${programHelp[program].name} does not hand over an email that is dragged to a web page. ${programHelp[program].how} Then drop the file it saves here, or choose it.`;
