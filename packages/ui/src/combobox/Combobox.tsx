// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';

import { cx } from '../cx.ts';
import { Input } from '../FormField.tsx';
import { usePickerError } from './PickerFrame.tsx';

export interface ComboboxOption {
  id: string;
  label: string;
  /** A second line, such as a reference. */
  secondary?: string;
}

export interface ComboboxGroup {
  id: string;
  /** The visible heading. */
  label: string;
  /** Reads the heading out without showing it, for a group of one that says what it is. */
  hideLabel?: boolean;
  options: readonly ComboboxOption[];
  /** Plain text after the group's options. It is not an option. */
  note?: string;
}

export interface ComboboxProps {
  /** The visible label. */
  label: string;
  /** Shown under the label and read with the input, such as the shortcut. */
  hint?: string;
  value: string;
  onValueChange: (value: string) => void;
  groups: readonly ComboboxGroup[];
  /** Results are on their way. */
  loading?: boolean;
  /** One short line under the box, read out politely when it changes. */
  status?: string;
  onSelect: (optionId: string) => void;
  /** Enter with nothing highlighted. Left out, it does nothing. */
  onSubmit?: () => void;
  /** For moving focus into the box from elsewhere. */
  inputRef?: Ref<HTMLInputElement>;
  /**
   * For a page header, where there is one line of room. The label shows
   * inside the empty box, the label and hint are still read out, and the
   * status line floats under the box when there is no list to show.
   */
  compact?: boolean;
}

/**
 * An editable combobox with a grouped list of options (WAI-ARIA 1.2, list
 * autocomplete). Focus stays in the input; the arrow keys move a highlight
 * across the groups, skipping their headings. It knows nothing of what the
 * options are: the caller supplies them and decides what opening one does.
 */
export function Combobox({
  label,
  hint,
  value,
  onValueChange,
  groups,
  loading = false,
  status,
  onSelect,
  onSubmit,
  inputRef,
  compact = false,
}: ComboboxProps) {
  const base = useId();
  const errorId = usePickerError();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState({ groups, index: -1 });
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const flat = useMemo(() => groups.flatMap((group) => group.options), [groups]);
  // A new set of results starts with nothing highlighted.
  const active = highlight.groups === groups ? highlight.index : -1;
  const setActive = (next: number | ((current: number) => number)) => {
    setHighlight({ groups, index: typeof next === 'function' ? next(active) : next });
  };
  const visible = open && flat.length > 0;
  const optionId = (index: number) => `${base}-option-${String(index)}`;
  const activeId = visible && active >= 0 ? optionId(active) : undefined;

  useEffect(() => {
    if (activeId !== undefined) {
      document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeId]);

  useEffect(() => {
    if (!visible) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
    };
  }, [visible]);

  const choose = (index: number) => {
    const option = flat[index];
    if (option) {
      setOpen(false);
      onSelect(option.id);
    }
  };

  // Clicks are heard on the list, so the options need no handlers of their own:
  // they are never focused, and the keyboard works through the input.
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const keepFocus = (event: MouseEvent) => {
      event.preventDefault();
    };
    const pick = (event: MouseEvent) => {
      const option = (event.target as Element).closest<HTMLElement>('[role="option"]');
      if (option) choose(Number(option.dataset['index']));
    };
    element.addEventListener('mousedown', keepFocus);
    element.addEventListener('click', pick);
    return () => {
      element.removeEventListener('mousedown', keepFocus);
      element.removeEventListener('click', pick);
    };
  });

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (flat.length === 0) return;
      if (!visible) {
        setOpen(true);
        setActive(event.key === 'ArrowDown' ? 0 : flat.length - 1);
      } else {
        setActive((current) =>
          event.key === 'ArrowDown'
            ? Math.min(current + 1, flat.length - 1)
            : Math.max(current - 1, 0),
        );
      }
    } else if (event.key === 'Enter' && visible && active >= 0) {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Enter' && onSubmit !== undefined) {
      event.preventDefault();
      setOpen(false);
      onSubmit();
    } else if (event.key === 'Escape') {
      if (visible) {
        event.preventDefault();
        setOpen(false);
      } else if (value !== '') {
        event.preventDefault();
        onValueChange('');
      }
    }
  }

  const hintId = `${base}-hint`;
  const listId = `${base}-list`;
  let index = 0;

  return (
    <div ref={root} className={cx('relative flex min-w-0 flex-col', !compact && 'gap-1')}>
      <label
        htmlFor={`${base}-input`}
        className={compact ? 'sr-only' : 'text-body font-medium text-ink'}
      >
        {label}
      </label>
      {hint && (
        <p id={hintId} className={compact ? 'sr-only' : 'text-body text-muted'}>
          {hint}
        </p>
      )}
      <Input
        ref={inputRef}
        id={`${base}-input`}
        role="combobox"
        aria-expanded={visible}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        aria-describedby={cx(hint && hintId, errorId) || undefined}
        aria-invalid={errorId === undefined ? undefined : true}
        autoComplete="off"
        spellCheck={false}
        placeholder={compact ? label : undefined}
        value={value}
        onChange={(event) => {
          setOpen(true);
          onValueChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setOpen(false);
        }}
      />
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label={label}
        aria-busy={loading}
        hidden={!visible}
        className={cx(
          'absolute top-full z-20 mt-1 w-full min-w-48 overflow-y-auto rounded-md border border-edge bg-surface py-1 shadow-lg',
          compact ? 'max-h-[min(32rem,70dvh)]' : 'max-h-80',
        )}
      >
        {groups.map((group) => {
          const headingId = `${base}-group-${group.id}`;
          return (
            <div key={group.id} role="group" aria-labelledby={headingId}>
              <div
                id={headingId}
                role="presentation"
                className={
                  group.hideLabel ? 'sr-only' : 'px-3 py-1 text-body font-medium text-muted'
                }
              >
                {group.label}
              </div>
              {group.options.map((option) => {
                const position = index++;
                return (
                  <div
                    key={option.id}
                    id={optionId(position)}
                    role="option"
                    aria-selected={position === active}
                    className={cx(
                      'flex min-h-target cursor-pointer flex-col border-l-4 border-transparent px-3 py-1 text-body text-ink',
                      'hover:bg-sunken aria-selected:border-accent aria-selected:bg-accent-soft aria-selected:font-medium',
                      // Forced colours paint no backgrounds and draw every bar, so the active option takes the system's selection colours.
                      'aria-selected:forced-selected',
                    )}
                    data-index={position}
                  >
                    <span className="[overflow-wrap:anywhere]">{option.label}</span>
                    {option.secondary && (
                      <span className="text-muted [overflow-wrap:anywhere] forced-colors:text-inherit">
                        {option.secondary}
                      </span>
                    )}
                  </div>
                );
              })}
              {group.note && (
                <div role="presentation" className="px-3 py-1 text-body text-muted">
                  {group.note}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p
        role="status"
        className={cx(
          'text-body text-muted',
          !compact && 'min-h-6',
          compact &&
            (status && !visible
              ? 'absolute top-full z-20 mt-1 w-full min-w-48 rounded-md border border-edge bg-surface px-3 py-2 shadow-lg'
              : 'sr-only'),
        )}
      >
        {status}
      </p>
    </div>
  );
}
