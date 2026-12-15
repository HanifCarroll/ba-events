import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

describe("robots.txt", () => {
  const robots = readFileSync(
    resolve(process.cwd(), "static/robots.txt"),
    "utf8"
  );
  const lines = robots.split(/\r?\n/).map((line) => line.trim());

  it("allows public event artwork while keeping other /api/ and auth routes disallowed", () => {
    expect(lines).toContain("Allow: /");
    expect(lines).toContain("Allow: /api/event-artwork/");
    expect(lines).toContain("Disallow: /api/");
    expect(lines).toContain("Disallow: /login");
    expect(lines).toContain("Sitemap: https://baeventos.com/sitemap.xml");
  });

  it("allows AI search crawlers and disallows GPTBot training crawler", () => {
    expect(lines).toContain("User-agent: OAI-SearchBot");
    expect(lines).toContain("User-agent: PerplexityBot");
    expect(lines).toContain("User-agent: Claude-SearchBot");
    expect(lines).toContain("User-agent: ClaudeBot");
    const gptIdx = lines.indexOf("User-agent: GPTBot");
    expect(gptIdx).toBeGreaterThan(-1);
    expect(lines[gptIdx + 1]).toBe("Disallow: /");
  });
});
