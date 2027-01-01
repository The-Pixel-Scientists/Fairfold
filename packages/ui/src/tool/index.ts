// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the staff pages of a tool share: its page gate, its lists read a page
// at a time, filters kept in the address, labelled boxes, lists edited
// whole, and the ways an action asks, confirms and says what went wrong. A
// tool's own pages hold only what is its own.

export {
  useParam,
  gateFor,
  LinkButton,
  Section,
  None,
  ConfirmDialog,
  FormDialog,
} from './Page.tsx';
export type { Denied } from './Page.tsx';
export { PagedTable } from './PagedTable.tsx';
export type { PagedTableProps } from './PagedTable.tsx';
export { AddFile } from './AddFile.tsx';
export { DropEmail } from './email/DropEmail.tsx';
export type { EmailToRead } from './email/DropEmail.tsx';
export { EmailDialog } from './email/EmailDialog.tsx';
export { EmailInBrief } from './email/EmailInBrief.tsx';
export type { BriefEmail } from './email/EmailInBrief.tsx';
export { CalendarLink, useCalendarParts } from './CalendarLink.tsx';
export type { CalendarLinkProps } from './CalendarLink.tsx';
export { OwnLists } from './OwnLists.tsx';
export { PersonPicker, PersonField, PickedField } from './PersonPicker.tsx';
export type { Found, FoundPerson } from './PersonPicker.tsx';
export { References } from './References.tsx';
export type {
  ListedReference,
  NamedReferee,
  ReferencesProps,
  ReferencesShown,
} from './References.tsx';
export { SearchForm } from './SearchForm.tsx';
export { TodoList } from './TodoList.tsx';
export type { TodoItem } from './TodoList.tsx';
export { WaitingList } from './WaitingList.tsx';
export type { WaitingItem } from './WaitingList.tsx';
export { keep, send, moved, Entry, wrongIn, without, typedNumber } from './entries.tsx';
export type { Kept } from './entries.tsx';
export {
  TextField,
  AreaField,
  ChoiceField,
  MoneyField,
  inCurrency,
  minorOf,
  named,
  titled,
} from './fields.tsx';
export { useRequestKey } from './again.ts';
export { useAskBeforeClearing } from './clearing.ts';
export type { AskBeforeClearing } from './clearing.ts';
export { fileInUtf8, fileWords } from './file-words.ts';
export { columnId, FileColumns, RowsInPages, UnreadRows } from './from-file.tsx';
export { useFilters, oneOf, anId, aDay, FilterSelect } from './filters.tsx';
export type { Filters } from './filters.tsx';
export { keepingOthers } from './keepingOthers.ts';
export { usePaged } from './paged.ts';
export type { Page, Paged } from './paged.ts';
export { naming, topField, refuseFields, chosen, pathField } from './problems.ts';
export { orReadAgain } from './orReadAgain.ts';
export { hasChanged, useOpened } from './useOpened.ts';
export type { OpenedAt } from './useOpened.ts';
export { useStepUp } from './useStepUp.tsx';
export type { StepUp } from './useStepUp.tsx';
export { count, counted, money, shortMonth, longMonth, monthsAfter, percent } from './words.ts';
export { GO_AHEAD, GoAhead } from './GoAhead.tsx';
export { SetUp } from './SetUp.tsx';
