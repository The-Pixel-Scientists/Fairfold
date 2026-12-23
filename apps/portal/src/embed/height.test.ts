// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the embed page tells the page around it, and what the script on that
// page (packages/ui/src/public/embed.js) does with it.

/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reportHeight } from './height.ts';

const EMBED = 'https://funder-forms.example.net';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('reportHeight', () => {
  const posted = vi.fn();
  let height = 0;
  let form: HTMLElement;

  beforeEach(() => {
    posted.mockReset();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = () => undefined;
        disconnect = () => undefined;
      },
    );
    form = document.createElement('div');
    form.innerHTML = '<h1 tabindex="-1">Your details</h1>';
    height = 640.4;
    form.getBoundingClientRect = () => ({ height }) as DOMRect;
    document.body.append(form);
  });

  const inFrame = () => vi.stubGlobal('parent', { postMessage: posted });
  const step = (name: string) => {
    const heading = document.createElement('h1');
    heading.tabIndex = -1;
    heading.textContent = name;
    form.replaceChildren(heading, document.createElement('input'));
    return heading;
  };

  it('says nothing outside a frame', async () => {
    reportHeight(form)();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted).not.toHaveBeenCalled();
  });

  it('sends the height, a new step once its heading has focus, and nothing after it stops', async () => {
    inFrame();
    const stop = reportHeight(form);
    await vi.waitFor(() => {
      expect(posted).toHaveBeenLastCalledWith({ formHeight: 641, newStep: false }, '*');
    });

    height = 300;
    step('Your project').focus();
    await vi.waitFor(() => {
      expect(posted).toHaveBeenLastCalledWith({ formHeight: 300, newStep: true }, '*');
    });

    height = 500;
    step('Your budget');
    form.querySelector('input')?.focus();
    await vi.waitFor(() => {
      expect(posted).toHaveBeenLastCalledWith({ formHeight: 500, newStep: false }, '*');
    });

    stop();
    const before = posted.mock.calls.length;
    height = 900;
    step('Check your answers');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted).toHaveBeenCalledTimes(before);
  });
});

describe('public/embed.js', () => {
  const source = readFileSync(
    join(import.meta.dirname, '../../../../packages/ui/src/public/embed.js'),
    'utf8',
  );

  /** Runs the file as the browser does, loaded from the embed host, and gives a page with two frames. */
  function page() {
    const script = document.createElement('script');
    Object.defineProperty(script, 'src', { value: `${EMBED}/embed.js` });
    vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
    const listening = vi.spyOn(window, 'addEventListener');
    window.eval(source);
    const listener = listening.mock.calls.find(([type]) => type === 'message')?.[1];
    if (typeof listener !== 'function') throw new Error('embed.js does not listen.');
    const frames = [0, 1].map(() => document.body.appendChild(document.createElement('iframe')));
    const from = (frame: HTMLIFrameElement | undefined, data: unknown, origin = EMBED) => {
      listener.call(
        window,
        new MessageEvent('message', { data, origin, source: frame?.contentWindow ?? null }),
      );
    };
    return { frames, from };
  }

  it('fits only the frame that sent its height', () => {
    const { frames, from } = page();
    from(frames[1], { formHeight: 912.2, newStep: false });
    expect(frames.map((frame) => frame.style.height)).toEqual(['', '913px']);
    from(frames[1], { formHeight: 10_000_000 });
    expect(frames[1]?.style.height).toBe('20000px');
  });

  it('ignores any other website, and anything that is not a height', () => {
    const { frames, from } = page();
    from(frames[0], { formHeight: 900 }, 'https://elsewhere.example');
    for (const data of [
      null,
      'x',
      {},
      { formHeight: '900' },
      { formHeight: -1 },
      { formHeight: NaN },
    ]) {
      from(frames[0], data);
    }
    expect(frames[0]?.style.height).toBe('');
  });

  it('brings the frame back into view for a new step only when its top has gone above the window', () => {
    const { frames, from } = page();
    const [frame] = frames;
    if (frame === undefined) throw new Error('No frame.');
    const scroll = vi.fn();
    frame.scrollIntoView = scroll;
    let top = 40;
    frame.getBoundingClientRect = () => ({ top }) as DOMRect;
    from(frame, { formHeight: 500, newStep: true });
    top = -200;
    from(frame, { formHeight: 500, newStep: false });
    expect(scroll).not.toHaveBeenCalled();
    from(frame, { formHeight: 500, newStep: true });
    expect(scroll).toHaveBeenCalledOnce();
  });
});
