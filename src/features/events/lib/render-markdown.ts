import { Marked, Renderer, type Tokens } from "marked";

import { stripControlChars } from "#shared/lib/utils/control-chars.ts";

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

function safeUrl(
  raw: string | null | undefined,
  allowMailto: boolean
): string | null {
  if (!raw) return null;
  // Strip ASCII control characters and surrounding whitespace before URL parsing.
  const cleaned = stripControlChars(raw, "").trim();
  if (!cleaned) return null;
  try {
    const url = new URL(cleaned);
    if (
      url.protocol === "https:" ||
      url.protocol === "http:" ||
      (allowMailto && url.protocol === "mailto:")
    ) {
      return url.href;
    }
    return null;
  } catch {
    return null;
  }
}

const renderer = new Renderer();

renderer.html = ({ text }: Tokens.HTML | Tokens.Tag): string =>
  escapeHtml(text);

renderer.link = function ({ href, title, tokens }: Tokens.Link): string {
  const label = this.parser.parseInline(tokens);
  const safe = safeUrl(href, true);
  if (!safe) return label;
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  return `<a href="${escapeHtml(safe)}"${titleAttr} target="_blank" rel="noopener noreferrer">${label}</a>`;
};

renderer.image = ({ href, title, text }: Tokens.Image): string => {
  const safe = safeUrl(href, false);
  if (!safe) return escapeHtml(text);
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  return `<img src="${escapeHtml(safe)}" alt="${escapeHtml(text)}"${titleAttr} loading="lazy" />`;
};

const markdownParser = new Marked({
  gfm: true,
  breaks: false,
  async: false,
  renderer,
});

/**
 * Render untrusted event description markdown to sanitized HTML on both server
 * and client without requiring a browser DOM.
 */
export function renderMarkdownToHtml(
  markdown: string | null | undefined
): string {
  if (!markdown || !markdown.trim()) return "";
  return (markdownParser.parse(markdown, { async: false }) as string).trim();
}
