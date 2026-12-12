import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { renderMarkdownToHtml } from "#features/events/lib/render-markdown.ts";

const VOID_TAGS = new Set(["br", "hr", "img"]);
const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

function decodeEntities(value: string): string {
  return value.replace(
    /&(?:amp|lt|gt|quot|#39|apos);/g,
    (match) => ENTITY_MAP[match] ?? match
  );
}

interface ParsedElement {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: Array<ParsedNode>;
}

type ParsedNode = string | ParsedElement;

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:="([^"]*)")?/g;
  let match: RegExpExecArray | null = re.exec(raw);
  while (match !== null) {
    const name = match[1]?.toLowerCase();
    if (name) {
      attrs[name] = decodeEntities(match[2] ?? "");
    }
    match = re.exec(raw);
  }
  return attrs;
}

function parseSanitizedHtml(html: string): ReadonlyArray<ParsedNode> {
  const root: Array<ParsedNode> = [];
  const stack: Array<ParsedElement> = [];
  const push = (node: ParsedNode) => {
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else root.push(node);
  };

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*?)\s*(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null = tokenRe.exec(html);
  while (match !== null) {
    if (match[5] !== undefined) {
      push(decodeEntities(match[5]));
    } else {
      const closing = match[1] === "/";
      const tag = (match[2] ?? "").toLowerCase();
      const rawAttrs = match[3] ?? "";
      const selfClosing = match[4] === "/" || VOID_TAGS.has(tag);
      if (closing) {
        for (let idx = stack.length - 1; idx >= 0; idx--) {
          if (stack[idx]?.tag === tag) {
            stack.length = idx;
            break;
          }
        }
      } else {
        const element: ParsedElement = {
          tag,
          attrs: parseAttributes(rawAttrs),
          children: [],
        };
        push(element);
        if (!selfClosing) {
          stack.push(element);
        }
      }
    }
    match = tokenRe.exec(html);
  }
  return root;
}

function renderParsedNode<M>(
  h: Html.H<M>,
  node: ParsedNode,
  index: number
): View.Content<M> {
  if (typeof node === "string") return h.text(node);
  const children = node.children.map((child, childIdx) =>
    renderParsedNode(h, child, childIdx)
  );
  const key = `${node.tag}-${index}`;
  switch (node.tag) {
    case "p":
      return h.p.key(key).children(children);
    case "strong":
    case "b":
      return h.strong.key(key).children(children);
    case "em":
    case "i":
      return h.em.key(key).children(children);
    case "del":
    case "s":
      return h.del.key(key).children(children);
    case "ul":
      return h.ul.key(key).children(children);
    case "ol":
      return h.ol.key(key).children(children);
    case "li":
      return h.li.key(key).children(children);
    case "blockquote":
      return h.blockquote.key(key).children(children);
    case "pre":
      return h.pre.key(key).children(children);
    case "code":
      return h.code.key(key).children(children);
    case "h1":
      return h.h1.key(key).children(children);
    case "h2":
      return h.h2.key(key).children(children);
    case "h3":
      return h.h3.key(key).children(children);
    case "h4":
      return h.h4.key(key).children(children);
    case "h5":
      return h.h5.key(key).children(children);
    case "h6":
      return h.h6.key(key).children(children);
    case "br":
      return h.br.key(key);
    case "hr":
      return h.hr.key(key);
    case "a": {
      const attrs: Record<string, string> = {};
      if (node.attrs.href) attrs.href = node.attrs.href;
      if (node.attrs.title) attrs.title = node.attrs.title;
      if (node.attrs.target) attrs.target = node.attrs.target;
      if (node.attrs.rel) attrs.rel = node.attrs.rel;
      return h.a.key(key).attrs(attrs).children(children);
    }
    case "img": {
      const attrs: Record<string, string> = {};
      if (node.attrs.src) attrs.src = node.attrs.src;
      if (node.attrs.alt !== undefined) attrs.alt = node.attrs.alt;
      if (node.attrs.title) attrs.title = node.attrs.title;
      attrs.loading = "lazy";
      return h.img.key(key).attrs(attrs);
    }
    case "table":
      return h.table.key(key).children(children);
    case "thead":
      return h.thead.key(key).children(children);
    case "tbody":
      return h.tbody.key(key).children(children);
    case "tr":
      return h.tr.key(key).children(children);
    case "th":
      return h.th.key(key).children(children);
    case "td":
      return h.td.key(key).children(children);
    default:
      return h.span.key(key).children(children);
  }
}

/**
 * Renders untrusted event markdown using `renderMarkdownToHtml` into pure
 * Effect UI virtual nodes (XSS-safe on both SSR and client hydration).
 */
export function renderMarkdownView<M>(
  h: Html.H<M>,
  markdown: string | null | undefined
): ReadonlyArray<View.Content<M>> {
  const html = renderMarkdownToHtml(markdown);
  if (!html) return [];
  return parseSanitizedHtml(html).map((node, index) =>
    renderParsedNode(h, node, index)
  );
}
