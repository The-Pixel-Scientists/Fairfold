// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The component library shared by the console and the portal. Apps import
// from here and never from Radix directly (ADR 0006). Import the stylesheet
// once per app: `@pixel-scientists/ui/styles.css`.

export { AppShell, MAIN_CONTENT_ID } from './AppShell.tsx';
export type { AppShellProps } from './AppShell.tsx';
export { Button, buttonClassName, buttonLook } from './Button.tsx';
export type { ButtonLook, ButtonProps, ButtonVariant } from './Button.tsx';
export { Checkbox } from './Checkbox.tsx';
export type { CheckboxProps } from './Checkbox.tsx';
export { CheckboxGroup } from './CheckboxGroup.tsx';
export type { CheckboxGroupProps, CheckboxOption } from './CheckboxGroup.tsx';
export { EmptyState } from './EmptyState.tsx';
export type { EmptyStateProps } from './EmptyState.tsx';
export { AddToCalendar } from './AddToCalendar.tsx';
export type { AddToCalendarProps, PageCalendarEntry } from './AddToCalendar.tsx';
export { ErrorSummary, labelledProblem } from './ErrorSummary.tsx';
export type { ErrorSummaryItem, ErrorSummaryProps } from './ErrorSummary.tsx';
export { FieldGroup } from './FieldGroup.tsx';
export type { FieldGroupProps } from './FieldGroup.tsx';
export { FormField, Input, Select, Textarea, useFormFieldControl } from './FormField.tsx';
export type {
  FormFieldControlProps,
  FormFieldProps,
  InputProps,
  SelectProps,
  TextareaProps,
} from './FormField.tsx';
export { LoadingState } from './LoadingState.tsx';
export type { LoadingStateProps } from './LoadingState.tsx';
export { PageHeading } from './PageHeading.tsx';
export type { PageHeadingProps } from './PageHeading.tsx';
export { ProductMark } from './ProductMark.tsx';
export { RadioGroup } from './RadioGroup.tsx';
export type { RadioGroupProps, RadioOption } from './RadioGroup.tsx';
export { SkipLink } from './SkipLink.tsx';
export type { SkipLinkProps } from './SkipLink.tsx';
export { QrCode, qrSquares, qrSvg, type QrCodeProps, type QrSquares } from './QrCode.tsx';
export { CopyButton } from './CopyButton.tsx';
export type { CopyButtonProps } from './CopyButton.tsx';
export { cx } from './cx.ts';
export { focusElement, scrollBehavior } from './focus.ts';
export { DateEntryProvider, DateInput } from './forms/DateInput.tsx';
export type { DateEntry, DateInputProps } from './forms/DateInput.tsx';
export { CurrencyInput } from './forms/NumberInput.tsx';
export * from './auth/index.ts';
export * from './data/index.ts';
export * from './dialog/index.ts';
export * from './forms/index.ts';
export * from './layout/index.ts';
export * from './session/index.ts';
export * from './router/index.ts';
export * from './scheme/index.ts';
export * from './theme/index.ts';
export * from './combobox/index.ts';
export * from './approval/index.ts';
export * from './record-access/index.ts';
export { CustomFieldsPanel } from './fields/CustomFieldsPanel.tsx';
export { shownValue } from './fields/shown.ts';
export type { CustomFieldsPanelProps } from './fields/CustomFieldsPanel.tsx';
export { SamePersonRecords } from './same-person/SamePersonRecords.tsx';
export type { SamePersonFound, SamePersonRecordsProps } from './same-person/SamePersonRecords.tsx';
export { RecordHistory } from './record-history/RecordHistory.tsx';
export type { RecordHistoryProps } from './record-history/RecordHistory.tsx';
export {
  actorName,
  changeCount,
  entityLabel,
  entityModule,
  eventCurrency,
  fieldLabel,
  formatWhen,
  moduleLabel,
  valueText,
} from './record-history/words.ts';
export * from './imports/index.ts';
export * from './tasks/index.ts';
export * from './working/index.ts';
export * from './expenses/index.ts';
