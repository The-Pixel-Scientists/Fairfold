// SPDX-License-Identifier: AGPL-3.0-or-later

import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';

import { cx } from '../cx.ts';

const PickerErrorContext = createContext<string | undefined>(undefined);

/** The id of what is wrong with the field a search box is in, or undefined when nothing is. */
export function usePickerError(): string | undefined {
  return useContext(PickerErrorContext);
}

export interface PickerFrameProps {
  /** The field's id, which an error summary links to. */
  id: string;
  /** What went wrong and how to fix it. Leave it out when the field is valid. */
  error?: string | undefined;
  /** A Combobox until something is chosen, then what was chosen with a way to choose again. */
  children: ReactNode;
}

/**
 * The field around a search box that chooses a record. The box inside is
 * marked invalid and described by the error, as a FormField does for its
 * control. An error summary's link lands on whatever can be used inside.
 */
export function PickerFrame({ id, error, children }: PickerFrameProps) {
  const errorId = `${id}-error`;
  const wrong = error !== undefined && error !== '';
  return (
    <div
      id={id}
      tabIndex={-1}
      data-part="field"
      data-focus="inside"
      className={cx('flex flex-col gap-2', wrong && 'border-l-4 border-danger pl-3')}
    >
      <PickerErrorContext.Provider value={wrong ? errorId : undefined}>
        {children}
      </PickerErrorContext.Provider>
      {wrong && (
        <p id={errorId} data-part="field-error" className="text-body font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
