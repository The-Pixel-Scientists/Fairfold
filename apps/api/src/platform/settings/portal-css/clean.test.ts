// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a funder's stylesheet may hold (ADR 0046): each thing it may not do is
// left out, however it is spelled, and everything else comes through.

import { describe, expect, it } from 'vitest';

import { cleanPortalCss } from './clean.ts';

const reasons = (css: string) => cleanPortalCss(css).report.removed.map(({ reason }) => reason);

describe('cleanPortalCss', () => {
  it('keeps ordinary rules, whatever modern CSS they use', () => {
    const kept = [
      "[data-part='button']{border-radius:999px}",
      'h1,h2{font-weight:700;letter-spacing:-.01em!important}',
      '[data-part=\'panel\']:not(:hover)>p::before{content:"— "}',
      ':root{--gap:calc(1rem + 2vw);--edge:#123456}',
      '@media (min-width:40em) and (prefers-color-scheme:dark){h1{color:oklch(70% 0.1 200)}}',
      '@supports (display:grid){main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}}',
      '@container (min-width:30em){p{color:red}}',
      '@layer a,b;@layer a{p{color:light-dark(#000,#fff)}}',
      '@keyframes rise{from{opacity:0}to{opacity:1;transform:translateY(0)}}',
      "[data-part='header']{background:linear-gradient(90deg,#fff,var(--edge))}",
      '[data-part=panel]{color:red;&:hover{color:blue}}',
    ].join('');
    const { css, report } = cleanPortalCss(kept);
    expect(report).toEqual({ removed: [], removedCount: 0, advice: [], adviceCount: 0 });
    expect(css.replaceAll(' ', '')).toBe(kept.replaceAll("'", '"').replaceAll(' ', ''));
  });

  it.each([
    ["@import 'https://example.org/a.css';", 'import'],
    ['@IMPORT url(a.css);', 'import'],
    ['@\\69mport "a.css";', 'at_rule'],
    ['@font-face{font-family:x;src:local(y)}', 'font'],
    ['@charset "utf-8";', 'at_rule'],
    ['@namespace svg url(http://www.w3.org/2000/svg);', 'at_rule'],
    ['@property --x{syntax:"*";inherits:false}', 'at_rule'],
    ['@page{margin:0}', 'at_rule'],
    ['p{background:url(https://example.org/x.png)}', 'address'],
    ['p{background:URL("//example.org/x.png")}', 'address'],
    ['p{background:u\\72l(https://example.org/x.png)}', 'unreadable'],
    ['p{background:\\75\\72\\6c(https://example.org/x.png)}', 'unreadable'],
    ["p{background:image-set('https://example.org/x.png' 1x)}", 'address'],
    ["p{background:-webkit-image-set('x.png' 1x)}", 'address'],
    ["p{background:image('x.png')}", 'address'],
    ['p{background:cross-fade(url(x.png),red)}', 'address'],
    ['p{background:paint(x)}', 'function'],
    ['p{background:-moz-element(#x)}', 'function'],
    ['p{--x:url(https://example.org/x.png)}', 'address'],
    ['p{color:var(--x, url(x.png))}', 'address'],
    ['p{width:expression(alert(1))}', 'script'],
    ['p{width:EXPRESSION(alert(1))}', 'script'],
    ['p{behavior:none}', 'script'],
    ['p{-moz-binding:none}', 'script'],
    ['p{b\\65havior:none}', 'unreadable'],
    ['p{*zoom:1}', 'unreadable'],
    ['p{color:red;;;colour red;}', 'unreadable'],
    ['p{--x:{a:b}}', 'unreadable'],
    ['@media screen{p{background:url(x.png)}}', 'address'],
    ['p{&:hover{background:url(x.png)}}', 'address'],
    ['@supports (background:url(x.png)){p{color:red}}', 'address'],
    ['<!-- p{color:red} -->', 'unreadable'],
  ])('leaves out %s', (css, reason) => {
    const cleaned = cleanPortalCss(`h1{color:red}${css}`);
    expect(cleaned.report.removed.map((found) => found.reason)).toContain(reason);
    expect(cleaned.css.toLowerCase()).not.toMatch(
      /url|import|font-face|example\.org|x\.png|expression|behavior|binding|\\|<!--/,
    );
  });

  it('keeps the good declarations beside one it leaves out', () => {
    expect(cleanPortalCss('p{color:red;background:url(x);margin:0}').css).toBe(
      'p{color:red;margin:0}',
    );
  });

  it('says the line and the words of what it left out, a few at a time', () => {
    const { report } = cleanPortalCss('/* one */\nh1 { color: red }\n\n  @import "a.css";\n');
    expect(report.removed).toEqual([{ line: 4, text: '@import "a.css";', reason: 'import' }]);
    const many = cleanPortalCss('p{behavior:none}\n'.repeat(120)).report;
    expect(many.removed).toHaveLength(50);
    expect(many.removedCount).toBe(120);
  });

  it('never lets text the parser could not close swallow or escape', () => {
    for (const css of [
      'p{color:red',
      'p{content:"',
      "p{content:'a\nb';color:red}",
      '/* never closed p{color:red}',
      '}}}p{color:red}',
      'p{color:red}</style><script>alert(1)</script>',
      'p{background:url(',
      'p{background:url("a b" c)}',
      '@media{',
      '\uFEFFp{color:red}',
    ]) {
      const { css: out } = cleanPortalCss(css);
      expect(out, css).not.toMatch(/url|script|style/);
      expect(cleanPortalCss(out).css, css).toBe(out);
    }
  });

  it('gives up safely on a stylesheet nested too deep to read, and quickly', () => {
    const started = performance.now();
    for (const css of [
      `p{width:${'('.repeat(60_000)}}`,
      'a{'.repeat(20_000),
      `p{width:${'calc('.repeat(12_000)}}`,
      '@media all{'.repeat(5_000),
      `:not(${':not('.repeat(12_000)}{color:red}`,
      `${'a,'.repeat(32_000)}a{color:red}`,
      '[data-part=x]{color:red}'.repeat(2_700),
    ]) {
      expect(cleanPortalCss(css).css).not.toMatch(/url/);
    }
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it('advises on class names, parts that do not exist and hidden focus, and keeps them', () => {
    const { css, report } = cleanPortalCss(
      ".text-lg{color:red}\n[data-part='buton']{color:red}\na:focus-visible{outline:none}",
    );
    expect(report.removedCount).toBe(0);
    expect(report.advice.map(({ line, reason }) => [line, reason])).toEqual([
      [1, 'class'],
      [2, 'part'],
      [3, 'focus'],
    ]);
    expect(css).toContain('.text-lg{color:red}');
  });

  it('answers nothing for a stylesheet with nothing left', () => {
    expect(cleanPortalCss('@import "a.css";').css).toBe('');
    expect(cleanPortalCss('/* only a comment */')).toMatchObject({
      css: '',
      report: { removedCount: 0 },
    });
    expect(reasons('')).toEqual([]);
  });
});
