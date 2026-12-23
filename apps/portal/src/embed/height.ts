// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tells the page around the frame how tall the form is, and when a new step
// has begun, so embed.js can fit the frame and bring its top into view
// (ADR 0035). Both are sent to any parent, because neither says anything
// about the person or their answers, and the browser has already checked that
// the funder allows this website. Nothing is read from the parent.

/** Reports `element`'s height now and whenever it changes. Returns a function that stops. */
export function reportHeight(element: HTMLElement): () => void {
  if (window.parent === window) return () => undefined;
  const headingNow = () => element.querySelector('h1');
  let step = headingNow()?.textContent;
  let last = 0;
  let waiting = 0;

  const report = () => {
    waiting = 0;
    const formHeight = Math.ceil(element.getBoundingClientRect().height);
    const heading = headingNow();
    // A step opens with focus on its heading. When focus is on a question
    // instead, the person asked for that question and the page stays put.
    const newStep =
      step !== undefined &&
      heading !== null &&
      heading.textContent !== step &&
      document.activeElement === heading;
    if (heading !== null) step = heading.textContent;
    if (formHeight === last && !newStep) return;
    last = formHeight;
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration
    window.parent.postMessage({ formHeight, newStep }, '*');
  };
  /** Once a frame is drawn, so the new step has its height and focus. */
  const soon = () => {
    if (waiting === 0) waiting = window.requestAnimationFrame(report);
  };

  const sizes = new ResizeObserver(soon);
  sizes.observe(element);
  const steps = new MutationObserver(soon);
  steps.observe(element, { childList: true, subtree: true });
  soon();
  return () => {
    sizes.disconnect();
    steps.disconnect();
    window.cancelAnimationFrame(waiting);
  };
}
