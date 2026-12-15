import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

interface RobotsGroup {
  readonly agents: string[];
  readonly rules: string[];
}

function parseRobotsGroups(content: string): {
  readonly groups: RobotsGroup[];
  readonly sitemaps: string[];
} {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let seenRule = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("Sitemap:")) {
      sitemaps.push(line);
      continue;
    }
    if (line.startsWith("User-agent:")) {
      const agent = line.slice("User-agent:".length).trim();
      if (!current || seenRule) {
        current = { agents: [agent], rules: [] };
        groups.push(current);
        seenRule = false;
      } else {
        current.agents.push(agent);
      }
      continue;
    }
    if (current) {
      current.rules.push(line);
      seenRule = true;
    }
  }

  return { groups, sitemaps };
}

const EXPECTED_PUBLIC_RULES = [
  "Allow: /",
  "Allow: /api/event-artwork/",
  "Disallow: /admin/",
  "Disallow: /saved",
  "Disallow: /profile",
  "Disallow: /api/",
  "Disallow: /login",
  "Disallow: /register",
  "Disallow: /auth/",
];

describe("robots.txt", () => {
  const robots = readFileSync(
    resolve(process.cwd(), "static/robots.txt"),
    "utf8"
  );
  const { groups, sitemaps } = parseRobotsGroups(robots);
  const groupFor = (agent: string) =>
    groups.find((group) => group.agents.includes(agent));

  it("allows public event artwork while keeping other /api/ and auth routes disallowed", () => {
    expect(groupFor("*")?.rules).toEqual(EXPECTED_PUBLIC_RULES);
    expect(sitemaps).toContain("Sitemap: https://baeventos.com/sitemap.xml");
  });

  it("allows all six AI search crawlers with the same private disallows and disallows GPTBot", () => {
    for (const bot of [
      "OAI-SearchBot",
      "ChatGPT-User",
      "PerplexityBot",
      "Claude-SearchBot",
      "ClaudeBot",
      "GoogleOther",
    ]) {
      expect(groupFor(bot)?.rules).toEqual(EXPECTED_PUBLIC_RULES);
    }

    expect(groupFor("GPTBot")?.rules).toEqual(["Disallow: /"]);
  });
});
