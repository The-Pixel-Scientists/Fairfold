// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Makes a funder's stylesheet safe to serve on its portal (ADR 0046). The
// text is parsed, and a new stylesheet is written from the parts of it that
// this file knows. Nothing is copied across as text the parser did not
// understand, so an at-rule, a function or a property in an odd spelling is
// left out rather than guessed at. What is left can change how a page looks
// and cannot load anything, from anywhere.

import {
  MAX_PORTAL_CSS_FINDINGS,
  portalParts,
  type PortalCssAdvice,
  type PortalCssRemoval,
  type PortalCssReport,
} from '@pixel-scientists/domain/platform/settings';
import { generate, List, parse, walk, type CssNode } from 'css-tree';

export interface CleanCss {
  /** What may be served. Empty when nothing was left. */
  readonly css: string;
  readonly report: PortalCssReport;
}

const AT_RULES = new Set([
  'media',
  'supports',
  'container',
  'layer',
  'keyframes',
  '-webkit-keyframes',
]);

/**
 * The functions kept. None takes an address: `image()`, `image-set()`,
 * `cross-fade()`, `src()`, `element()` and `paint()` are left out with
 * `url()`, and so is any function not named here.
 */
const FUNCTIONS = new Set(
  `var env attr calc min max clamp round mod rem sin cos tan asin acos atan atan2 pow sqrt hypot log
   exp abs sign counter counters
   rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark
   linear-gradient radial-gradient conic-gradient repeating-linear-gradient
   repeating-radial-gradient repeating-conic-gradient
   matrix matrix3d perspective rotate rotate3d rotatex rotatey rotatez scale scale3d scalex scaley
   scalez skew skewx skewy translate translate3d translatex translatey translatez
   blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia
   circle ellipse inset polygon rect xywh
   cubic-bezier steps linear minmax repeat fit-content`.split(/\s+/),
);

const ADDRESSES = new Set(['url', 'src', 'image', 'image-set', '-webkit-image-set', 'cross-fade']);
/** What old browsers ran as code. Nothing current does, and nobody writes them for a good reason. */
const SCRIPTS = new Set(['behavior', '-moz-binding', '-ms-behavior']);

/** A property as CSS writes it: no escape, and none of the marks old hacks put in front. */
const PROPERTY = /^(?:--[a-z0-9_-]+|-?[a-z][a-z0-9-]*)$/i;

const PARTS: ReadonlySet<string> = new Set(Object.keys(portalParts));

/** The reason to leave out something holding `node`, or null if every part of it is understood. */
function problemIn(node: CssNode): PortalCssRemoval | null {
  let found: PortalCssRemoval | null = null;
  walk(node, function look(part) {
    if (part.type === 'Raw') found ??= 'unreadable';
    else if (part.type === 'Url') found = 'address';
    else if (part.type === 'Function') {
      const name = part.name.toLowerCase();
      if (ADDRESSES.has(name)) found = 'address';
      else if (name === 'expression') found = 'script';
      else if (!FUNCTIONS.has(name)) found ??= 'function';
    }
    if (found === 'address' || found === 'script') return walk.break;
    return undefined;
  });
  return found;
}

/**
 * The same for the words before a block: a selector or an at-rule's
 * condition. A selector's own functions, such as `:not()`, are not
 * functions of a value, so the parser names them differently.
 */
function preludeProblem(node: CssNode | null | undefined): PortalCssRemoval | null {
  return node === null || node === undefined ? null : problemIn(node);
}

type Finding<Reason> = { line: number; text: string; reason: Reason };

class Findings<Reason> {
  readonly list: Finding<Reason>[] = [];
  count = 0;
  readonly #source: string;

  constructor(source: string) {
    this.#source = source;
  }

  add(reason: Reason, node: CssNode): void {
    this.count += 1;
    if (this.list.length >= MAX_PORTAL_CSS_FINDINGS) return;
    const { start, end } = node.loc ?? { start: { line: 1, offset: 0 }, end: { offset: 0 } };
    const text = this.#source.slice(start.offset, Math.min(end.offset, start.offset + 400));
    const [first = ''] = text.trim().split(/[\r\n\f{]/);
    this.list.push({
      line: Math.max(1, start.line),
      // Whole characters only, and nothing a screen could not show.
      text: Array.from(first.replace(/\p{C}/gu, '').trim()).slice(0, 60).join(''),
      reason,
    });
  }
}

/** The rules, declarations and at-rules worth keeping, in order. */
class Cleaner {
  readonly removed: Findings<PortalCssRemoval>;
  readonly advice: Findings<PortalCssAdvice>;

  constructor(source: string) {
    this.removed = new Findings(source);
    this.advice = new Findings(source);
  }

  children(nodes: List<CssNode>): List<CssNode> {
    const kept = new List<CssNode>();
    nodes.forEach((node) => {
      if (node.type === 'Comment') return;
      const reason = this.#refusal(node);
      if (reason !== null) {
        this.removed.add(reason, node);
        return;
      }
      if ((node.type === 'Rule' || node.type === 'Atrule') && node.block) {
        node.block.children = this.children(node.block.children);
        // A rule with nothing left in it does nothing. An empty layer still sets an order.
        if (node.block.children.isEmpty && node.type === 'Rule') return;
      }
      kept.appendData(node);
    });
    return kept;
  }

  #refusal(node: CssNode): PortalCssRemoval | null {
    switch (node.type) {
      case 'Atrule': {
        const name = node.name.toLowerCase();
        if (name === 'import') return 'import';
        if (name === 'font-face') return 'font';
        if (!AT_RULES.has(name)) return 'at_rule';
        return preludeProblem(node.prelude);
      }
      case 'Rule': {
        const reason = preludeProblem(node.prelude);
        if (reason === null) this.#adviseOnSelector(node);
        return reason;
      }
      case 'Declaration': {
        const property = node.property.toLowerCase();
        if (SCRIPTS.has(property)) return 'script';
        if (!PROPERTY.test(node.property)) return 'unreadable';
        const reason = problemIn(node.value);
        if (reason === null && /^outline(?:-style|-width)?$/.test(property)) {
          if (/^(?:none|0)\b/i.test(generate(node.value))) this.advice.add('focus', node);
        }
        return reason;
      }
      default:
        return 'unreadable';
    }
  }

  #adviseOnSelector(rule: Extract<CssNode, { type: 'Rule' }>): void {
    const found = new Set<PortalCssAdvice>();
    walk(rule.prelude, (part) => {
      if (part.type === 'ClassSelector') found.add('class');
      if (part.type === 'AttributeSelector' && part.name.name === 'data-part') {
        const value = part.value?.type === 'String' ? part.value.value : part.value?.name;
        if (part.matcher === '=' && value !== undefined && !PARTS.has(value)) found.add('part');
      }
    });
    for (const reason of found) this.advice.add(reason, rule);
  }
}

const unreadable = (source: string): CleanCss => ({
  css: '',
  report: {
    removed: [
      { line: 1, text: source.trim().slice(0, 40).replace(/\p{C}/gu, ''), reason: 'unreadable' },
    ],
    removedCount: 1,
    advice: [],
    adviceCount: 0,
  },
});

function clean(source: string): CleanCss {
  const sheet = parse(source, { positions: true, parseCustomProperty: true });
  if (sheet.type !== 'StyleSheet') return unreadable(source);
  const cleaner = new Cleaner(source);
  sheet.children = cleaner.children(sheet.children);
  return {
    css: generate(sheet),
    report: {
      removed: cleaner.removed.list,
      removedCount: cleaner.removed.count,
      advice: cleaner.advice.list,
      adviceCount: cleaner.advice.count,
    },
  };
}

/**
 * The stylesheet to serve for what a funder wrote, and what was left out.
 * What was written is read once more, and served only if that second reading
 * leaves nothing out: if the parser and its own output ever disagree, the
 * portal keeps the standard look.
 */
export function cleanPortalCss(source: string): CleanCss {
  try {
    const first = clean(source);
    if (first.css === '') return first;
    const again = clean(first.css);
    return again.report.removedCount === 0 && again.css === first.css ? first : unreadable(source);
  } catch {
    // Nesting too deep to read, for one. The text is a funder's own, so it is not logged.
    return unreadable(source);
  }
}
