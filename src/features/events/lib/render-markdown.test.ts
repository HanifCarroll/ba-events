import { describe, expect, it } from "vitest";

import { renderMarkdownToHtml } from "./render-markdown.ts";

describe("renderMarkdownToHtml", () => {
  it("returns an empty string for null, undefined, or whitespace-only input", () => {
    expect(renderMarkdownToHtml(null)).toBe("");
    expect(renderMarkdownToHtml(undefined)).toBe("");
    expect(renderMarkdownToHtml("")).toBe("");
    expect(renderMarkdownToHtml("   \n\t  ")).toBe("");
  });

  it("renders paragraphs, emphasis, lists, and safe links", () => {
    const html = renderMarkdownToHtml(
      [
        "Primera **línea** con *énfasis*.",
        "",
        "- Ítem 1",
        "- Ítem 2",
        "",
        "1. Paso uno",
        "2. Paso dos",
        "",
        'Ver [sitio](https://example.org/info "Info"), [http](http://example.org), y [mail](mailto:hola@example.org).',
      ].join("\n")
    );

    expect(html).toContain(
      "<p>Primera <strong>línea</strong> con <em>énfasis</em>.</p>"
    );
    expect(html).toContain("<ul>");
    expect(html).toContain("<li>Ítem 1</li>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<li>Paso uno</li>");
    expect(html).toContain(
      '<a href="https://example.org/info" title="Info" target="_blank" rel="noopener noreferrer">sitio</a>'
    );
    expect(html).toContain(
      '<a href="http://example.org/" target="_blank" rel="noopener noreferrer">http</a>'
    );
    expect(html).toContain(
      '<a href="mailto:hola@example.org" target="_blank" rel="noopener noreferrer">mail</a>'
    );
  });

  it("escapes raw block and inline HTML so no raw tags survive", () => {
    const html = renderMarkdownToHtml(
      [
        "<script>alert(1)</script>",
        "",
        'Texto <img src=x onerror=alert(1)> y <svg onload=alert(1)> y <iframe src="https://evil.test"></iframe> y <b>hi</b>.',
      ].join("\n")
    );

    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });

  it("strips unsafe link and image URL schemes while preserving display text", () => {
    const html = renderMarkdownToHtml(
      [
        "[clic](javascript:alert(1))",
        "[clic2](JaVaScRiPt:alert(1))",
        "[clic3](data:text/html,<script>alert(1)</script>)",
        "[clic4](vbscript:msgbox)",
        "![alt text](javascript:alert(1))",
        "![data img](data:image/svg+xml,<svg onload=alert(1)>)",
      ].join("\n\n")
    );

    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("vbscript:");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<img");
    expect(html).toContain("clic");
    expect(html).toContain("clic2");
    expect(html).toContain("clic3");
    expect(html).toContain("clic4");
    expect(html).toContain("alt text");
    expect(html).toContain("data img");
  });

  it("escapes quotes in link titles and hrefs without attribute breakout", () => {
    const html = renderMarkdownToHtml(
      '[sitio](https://example.org/?q="onmouseover="alert(1) "hola \\"mundo\\"")'
    );

    expect(html).toContain(
      '<a href="https://example.org/?q=%22onmouseover=%22alert(1)"'
    );
    expect(html).toContain('title="hola &quot;mundo&quot;"');
    expect(html).not.toContain('"onmouseover="');
  });
});
