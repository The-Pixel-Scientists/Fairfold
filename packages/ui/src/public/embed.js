// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For the page on a funder's own website that shows a form in a frame
// (ADR 0035): makes the frame as tall as the form in it, so nobody scrolls a
// box inside a page, and brings the top of the frame back into view when a
// new step of the form starts above what the person can see. A plain script,
// loaded from the embed host by the code the console gives staff to paste.
// It listens only to frames that came from the host it was loaded from, reads
// two values from them and sends nothing. Without it the frame keeps the
// height in its own code and scrolls.

/* global window, document, HTMLScriptElement, URL */

(() => {
  const script = document.currentScript;
  if (!(script instanceof HTMLScriptElement)) return;
  const { origin } = new URL(script.src);
  /** Taller than any real form, and short enough not to break the page around it. */
  const TALLEST = 20_000;

  window.addEventListener('message', (event) => {
    if (event.origin !== origin) return;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- each value is checked before it is used
    const { formHeight, newStep } = Object(event.data);
    if (typeof formHeight !== 'number' || !(formHeight > 0)) return;
    for (const frame of document.getElementsByTagName('iframe')) {
      if (frame.contentWindow !== event.source) continue;
      frame.style.height = `${String(Math.min(Math.ceil(formHeight), TALLEST))}px`;
      if (newStep === true && frame.getBoundingClientRect().top < 0) {
        frame.scrollIntoView({ block: 'start' });
      }
    }
  });
})();
