// A callout as another editor (Prism) keeps it in Markdown: one HTML block,
//   <div data-emoji="💡" data-type="callout"><p>Water <strong>early</strong>.</p></div>
// Read into a plain tree a view draws with its own nodes; note HTML never becomes HTML. Only the tags below are read, and
// of their attributes a numbered list's start and a link's href, handed on as written (each view has its own rule for
// which links it follows).
// Any other tag is text. A block that isn't whole and well nested is no callout (null): the view shows it all as text.
import { md } from './md.js';

const TAGS = { p: 'p', ul: 'ul', ol: 'ol', li: 'li', strong: 'strong', b: 'strong', em: 'em', i: 'em', s: 's', del: 's', code: 'code', a: 'a', br: 'br' };
const BULB = '💡', DEEPEST = 24;
const ATTRS = '((?:\\s+[^\\s<>"\'=/]+(?:="[^"]*"|=\'[^\']*\')?)*)\\s*';

/** Entities, as markdown-it reads them in the prose beside it (its unescapeAll reads `\\` marks too: kept as written). */
export const decodeText = (s) => md.utils.unescapeAll(s.replace(/\\/g, '\\\\'));
function attr(attrs, name) {
  // one attribute after another, so a name inside another's value is never taken for one
  for (const m of attrs.matchAll(/([^\s<>"'=/]+)(?:="([^"]*)"|='([^']*)')?/g)) if (m[1].toLowerCase() === name) return decodeText(m[2] ?? m[3] ?? '');
  return '';
}
/** An emoji, by what it can't be: long, plain ASCII, or with letters or marks in it (a keycap, 1️⃣, has its digit). */
function emojiOf(attrs) {
  const e = attr(attrs, 'data-emoji').trim();
  return e && e.length <= 16 && /[^\u0000-\u007f]/.test(e) && !/[a-z<>[\]|]/i.test(e) ? e : BULB;
}

/** `<p>…</p>…` → [{tag, href?, start?, children} | string], or null when its tags don't pair up. */
function inner(src) {
  const root = { tag: '', children: [] }, stack = [root], re = new RegExp('<(/?)([a-z][a-z0-9]*)' + ATTRS + '/?>', 'gi');
  const say = (raw) => {
    const top = stack[stack.length - 1], kids = top.children;
    const text = decodeText(stack.some((n) => n.tag === 'code') ? raw : raw.replace(/[ \t\r\n\f]+/g, ' '));
    // the space between two blocks is none of the words (between two words' marks it is)
    const prev = kids[kids.length - 1], apart = !prev || /^(p|ul|ol)$/.test(prev.tag);
    if (!text || (/^[ \t\r\n\f]*$/.test(text) && (/^(ul|ol)$/.test(top.tag) || (!top.tag && apart)))) return;
    if (typeof kids[kids.length - 1] === 'string') kids[kids.length - 1] += text; else kids.push(text);
  };
  let at = 0, m;
  while ((m = re.exec(src))) {
    const name = m[2].toLowerCase(), tag = Object.prototype.hasOwnProperty.call(TAGS, name) ? TAGS[name] : null;
    if (!tag) continue; // text, with what is around it
    say(src.slice(at, m.index)); at = re.lastIndex;
    if (tag === 'br') { stack[stack.length - 1].children.push({ tag, children: [] }); continue; }
    if (m[1]) { if (stack.length < 2 || stack.pop().tag !== tag) return null; continue; }
    if (stack.length > DEEPEST) return null;
    if (tag === 'a' && stack.some((n) => n.tag === 'a')) return null; // a tap goes to one place
    const node = { tag, children: [] };
    if (tag === 'a') node.href = attr(m[3], 'href');
    if (tag === 'ol' && /^\d{1,9}$/.test(attr(m[3], 'start'))) node.start = Number(attr(m[3], 'start'));
    stack[stack.length - 1].children.push(node); stack.push(node);
  }
  say(src.slice(at));
  return stack.length === 1 ? root.children : null;
}

/** An HTML block that is one callout, or several on lines that touch → [{emoji, line, children}] (line: from 0, in the
 *  block); anything else → null. */
export function htmlCallouts(src) {
  src = String(src);
  const re = new RegExp('\\s*<div' + ATTRS + '>', 'iy'), close = /<\/div>/gi, stop = src.trimEnd().length, out = [];
  const newlines = (s) => s.split('\n').length - 1;
  let at = 0, line = 0;
  while (at < stop) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m || attr(m[1], 'data-type') !== 'callout') return null;
    close.lastIndex = re.lastIndex;
    const end = close.exec(src);
    if (!end) return null;
    const words = src.slice(re.lastIndex, end.index), children = /<div\b/i.test(words) ? null : inner(words);
    if (!children) return null;
    line += newlines(m[0].slice(0, m[0].indexOf('<')));
    out.push({ emoji: emojiOf(m[1]), line, children });
    line += newlines(m[0].trimStart() + words);
    at = close.lastIndex;
  }
  return out.length ? out : null;
}
