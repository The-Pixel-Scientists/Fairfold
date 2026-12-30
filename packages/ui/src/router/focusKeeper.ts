// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Keeps a keyboard or screen reader user's place when the thing they had
// focus on goes. A browser drops focus on the body when the focused element is
// removed, so the next Tab starts from the top of the page and a screen reader
// says nothing. That happens whenever a button is replaced by the form it
// opens, a row is taken off a list, or a page loads itself again.
//
// It also takes someone to what is wrong in a form that has no error summary,
// as a short dialog has not: with focus left on the button, a screen reader
// says nothing when the message appears beside a field above it.

import { focusElement } from '../focus.ts';

const FIELDS =
  'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])';
const CONTROLS = 'button, a[href], summary, input, select, textarea';
const HEADINGS = 'h1, h2, h3, h4, h5, h6';
const ROWS = 'tr, li';
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/**
 * How long to wait before stepping in. A dialog that closes and a page that
 * looks after its own focus both act within a tick, and theirs wins.
 */
export const KEEP_AFTER_MS = 50;

/** How long a page has to show its heading before focus goes to the page as a whole. */
export const HEADING_WITHIN_MS = 1500;

/** How many controls that went are remembered, so the button a form replaced is known when it is back. */
const REMEMBERED = 5;

export interface FocusKeeper {
  /** Focuses the page's `h1`: now, or when it arrives if the page is still loading. */
  toHeading: (options?: FocusOptions) => void;
  stop: () => void;
}

/** What tells one control from another once it has been drawn again: what it is and what it says, or null. */
function identityOf(element: HTMLElement): string | null {
  const words = (element.getAttribute('aria-label') ?? element.textContent).trim() || element.id;
  return words === '' ? null : `${element.tagName}:${words}`;
}

function pathTo(element: HTMLElement, container: HTMLElement): HTMLElement[] {
  const path: HTMLElement[] = [];
  let at: HTMLElement | null = element;
  while (at !== null && at !== container) {
    path.push(at);
    at = at.parentElement;
  }
  return path;
}

const invalidIn = (scope: ParentNode) => [
  ...scope.querySelectorAll<HTMLElement>('[aria-invalid="true"]'),
];

/** Where a control was in a list: which list, and how many rows were before its own. */
interface Row {
  list: HTMLElement;
  row: HTMLElement;
  index: number;
}

/** The rows of a list that are its own, and not those of a list inside one of them. */
const rowsOf = (list: HTMLElement) =>
  [...list.children].filter((child): child is HTMLElement => child.matches(ROWS));

function rowAround(element: HTMLElement, container: HTMLElement): Row | null {
  const row = element.closest<HTMLElement>(ROWS);
  const list = row?.parentElement;
  if (!row || !list || !container.contains(list)) return null;
  return { list, row, index: rowsOf(list).indexOf(row) };
}

/**
 * The row that took the place of one that has gone, or the one before it where
 * it was the last. Null while the row is still there, or once the list has
 * gone or holds nothing.
 */
function rowInPlaceOf({ list, row, index }: Row): HTMLElement | null {
  if (row.isConnected || !list.isConnected) return null;
  const left = rowsOf(list);
  return left[index] ?? left.at(-1) ?? null;
}

/** A button that was pressed, until it is known whether the form took it. */
interface Press {
  button: HTMLButtonElement;
  /** The form or dialog the button is in. */
  scope: HTMLElement;
  /** What had focus then. Once it moves, the page or the person has seen to it. */
  focused: Element | null;
  /** The fields already wrong, which a button other than the form's own must not send anyone back to. */
  already: ReadonlySet<HTMLElement>;
}

/** The elements that match among `roots` and everything in them, in the order of the page. */
function matching(roots: readonly HTMLElement[], selector: string): HTMLElement[] {
  return roots.flatMap((root) => [
    ...(root.matches(selector) ? [root] : []),
    ...root.querySelectorAll<HTMLElement>(selector),
  ]);
}

/** The heading of the section around `element`, or of the nearest section above it that has one. */
function headingAround(element: HTMLElement, container: HTMLElement): HTMLElement | null {
  let at: HTMLElement | null = element.closest<HTMLElement>('section, [role="region"]');
  while (at !== null && container.contains(at)) {
    const heading = at.querySelector<HTMLElement>(HEADINGS);
    if (heading) return heading;
    at = at.parentElement?.closest<HTMLElement>('section, [role="region"]') ?? null;
  }
  return null;
}

/**
 * Watches the page inside the frame, and any dialog over it. `containerOf` is
 * asked for the page's element each time, because a change of frame, such as
 * leaving the sign-in pages for the app, draws a new one.
 *
 * When a button is pressed in a form and a field turns out to be wrong, focus
 * goes to the first such field, unless the form has moved it already. When the focused element is
 * taken away and nothing else has taken focus, focus goes to the first of:
 *
 * 1. the control that opened a dialog that has closed
 * 2. the page's `h1`, if it was on the one before
 * 3. the first field of a form that appeared as it went
 * 4. the same control drawn again, or the button a form had replaced
 * 5. the row that took the place of the row it was in: the row and not the
 *    button in it, so a key held down does not do the same to the next
 * 6. the heading of the section it was in
 * 7. the page's `h1`
 */
export function keepFocus(containerOf: () => HTMLElement | null): FocusKeeper {
  /** The element that has, or last had, focus: null once the person has let go of it. */
  let focused: HTMLElement | null = null;
  /** The last place in the page to have focus, and what was around it. */
  let place: HTMLElement[] = [];
  let identity: string | null = null;
  let rowed: Row | null = null;
  let gone: string[] = [];
  let arrived: HTMLElement[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let press: Press | null = null;
  let checking: ReturnType<typeof setTimeout> | undefined;
  /** Set while the page has no `h1` yet. */
  let awaiting: FocusOptions | null = null;

  /** What had focus when the wait for the heading began, so a person who moves on is left where they went. */
  let waitedFrom: Element | null = null;
  let giveUp: ReturnType<typeof setTimeout> | undefined;

  const stillWaiting = () => nothingFocused() || document.activeElement === waitedFrom;
  const nothingFocused = () =>
    document.activeElement === null || document.activeElement === document.body;
  const lost = () => focused !== null && !focused.isConnected && nothingFocused();

  function focusHeading(options: FocusOptions) {
    const heading = containerOf()?.querySelector<HTMLElement>('h1');
    clearTimeout(giveUp);
    if (heading) {
      awaiting = null;
      focusElement(heading, options);
      return;
    }
    // Focus on the page as a whole reads out its menu, so that is only for a page that stays without a heading.
    awaiting = { ...options, preventScroll: true };
    waitedFrom = document.activeElement;
    giveUp = setTimeout(() => {
      const container = containerOf();
      if (awaiting === null || !stillWaiting() || container === null) return;
      focusElement(container.querySelector<HTMLElement>('main') ?? container, awaiting);
      waitedFrom = document.activeElement;
    }, HEADING_WITHIN_MS);
  }

  function recover() {
    timer = undefined;
    const container = containerOf();
    const added = arrived.filter((element) => element.isConnected && container?.contains(element));
    arrived = [];
    if (!lost() || container === null) return;
    focused = null;
    if (place.length === 0 || document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }

    // A dialog has closed without giving focus back.
    const [last] = place;
    if (last?.isConnected) last.focus({ preventScroll: true });
    if (!nothingFocused()) return;

    // A page often draws its heading again with what it loaded: whoever was on the old one is not moved on past the new.
    if (last?.tagName === 'H1') {
      focusHeading({ preventScroll: true });
      return;
    }

    const before = place.find((element) => element instanceof HTMLFormElement);
    const form = matching(added, 'form')[0];
    // A form that says what the last one said is the same form, drawn again.
    if (form && form.textContent !== before?.textContent) {
      matching([form], FIELDS)[0]?.focus();
      if (!nothingFocused()) return;
    }

    const controls = matching(added, CONTROLS);
    gone
      .map((went) => controls.find((control) => identityOf(control) === went))
      .find((control) => control !== undefined)
      ?.focus({ preventScroll: true });
    if (!nothingFocused()) return;

    const next = rowed === null ? null : rowInPlaceOf(rowed);
    if (next !== null) {
      focusElement(next);
      return;
    }

    const survivor = place.find((element) => element.isConnected);
    const heading = survivor === undefined ? null : headingAround(survivor, container);
    if (heading) focusElement(heading, { preventScroll: true });
    else focusHeading({ preventScroll: true });
  }

  function checkForm() {
    checking = undefined;
    if (press === null) return;
    const { button, scope, focused: then, already } = press;
    if (!scope.isConnected || document.activeElement !== then) {
      press = null;
      return;
    }
    // Still being sent: a field can be marked from the last time until the answer comes.
    if (button.getAttribute('aria-disabled') === 'true') {
      checking = setTimeout(checkForm, KEEP_AFTER_MS);
      return;
    }
    const wrong = invalidIn(scope).find((field) => !already.has(field));
    if (wrong === undefined || wrong === then) return;
    press = null;
    wrong.focus();
  }

  function handleClick({ target }: MouseEvent) {
    const button = target instanceof Element ? target.closest('button') : null;
    const scope = button?.closest<HTMLElement>('form, [role="dialog"], [role="alertdialog"]');
    if (!button || !scope) return;
    press = {
      button,
      scope,
      focused: document.activeElement,
      already: new Set(button.type === 'submit' ? [] : invalidIn(scope)),
    };
    clearTimeout(checking);
    checking = setTimeout(checkForm, KEEP_AFTER_MS);
  }

  function handleFocusIn(event: FocusEvent) {
    if (!(event.target instanceof HTMLElement)) return;
    focused = event.target;
    const container = containerOf();
    if (container?.contains(focused)) {
      place = pathTo(focused, container);
      identity = identityOf(focused);
      rowed = rowAround(focused, container);
    } else if (!focused.closest(OVERLAYS)) {
      // The person has gone somewhere else, so the page has no place to keep.
      place = [];
    }
  }

  function handleFocusOut(event: FocusEvent) {
    if (event.relatedTarget !== null) return;
    const left = event.target;
    // A click on an empty part of the page lets go of focus on purpose. A removal is still under way here.
    setTimeout(() => {
      if (focused === left && focused?.isConnected && nothingFocused()) focused = null;
    }, 0);
  }

  const observer = new MutationObserver((records) => {
    if (awaiting !== null) {
      const heading = containerOf()?.querySelector<HTMLElement>('h1');
      if (heading) {
        const options = awaiting;
        awaiting = null;
        clearTimeout(giveUp);
        if (stillWaiting()) focusElement(heading, options);
      }
    }
    // The server's answer comes later than the first check.
    if (press !== null && checking === undefined) checking = setTimeout(checkForm, KEEP_AFTER_MS);
    if (!lost()) return;
    if (timer === undefined) {
      if (identity !== null) gone = [identity, ...gone].slice(0, REMEMBERED);
      timer = setTimeout(recover, KEEP_AFTER_MS);
    }
    for (const record of records) {
      for (const node of record.addedNodes) if (node instanceof HTMLElement) arrived.push(node);
    }
  });

  // Capture: before the form's own handler marks a field as wrong.
  document.addEventListener('click', handleClick, true);
  document.addEventListener('focusin', handleFocusIn);
  document.addEventListener('focusout', handleFocusOut);
  observer.observe(document.body, { childList: true, subtree: true });
  return {
    toHeading: (options = {}) => {
      gone = [];
      place = [];
      focusHeading(options);
    },
    stop: () => {
      document.removeEventListener('click', handleClick, true);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(checking);
      clearTimeout(giveUp);
    },
  };
}
