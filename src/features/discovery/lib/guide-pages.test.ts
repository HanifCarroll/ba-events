import { describe, expect, it } from "vitest";

import { discoveryAlternate } from "./discovery-links.ts";
import { discoveryLocale } from "./discovery-locale.ts";
import {
  getGuideByParentHub,
  getGuideByPath,
  getRelatedGuides,
  guidePages,
  guidePaths,
} from "./guide-pages.ts";

const positionalReference =
  /\b(arriba|abajo|esta página|esta lista|this page|this list|above|below)\b/i;

const markdownLink = /\[[^\]\n]+\]\([^)]+\)|https?:\/\//i;

describe("bilingual Content Capsule guides", () => {
  it("defines 6 paired ES/EN guides with compliant titles, descriptions, and alternates", () => {
    expect(guidePaths).toHaveLength(6);

    for (const path of guidePaths) {
      const guide = getGuideByPath(path);
      expect(guide).toBeDefined();
      if (!guide) continue;

      expect(guide.title.length).toBeLessThanOrEqual(65);
      expect(guide.description.length).toBeLessThanOrEqual(150);
      expect(discoveryLocale(guide.path)).toBe(guide.lang);

      const alternate = discoveryAlternate(guide.path);
      expect(alternate?.href).toBe(guide.alternatePath);
      expect(getGuideByPath(guide.alternatePath)?.alternatePath).toBe(
        guide.path
      );

      expect(getGuideByParentHub(guide.parentHub.href)?.path).toBe(guide.path);
      expect(getRelatedGuides(guide)).toHaveLength(2);
    }
  });

  it("keeps 60%+ sections as link-free 20-55 word Content Capsules without positional language", () => {
    for (const guide of Object.values(guidePages)) {
      const capsules = guide.sections.filter(
        (section) => typeof section.capsule === "string"
      );
      expect(capsules.length / guide.sections.length).toBeGreaterThanOrEqual(
        0.6
      );

      for (const section of capsules) {
        const capsule = section.capsule ?? "";
        const words = capsule.trim().split(/\s+/).length;
        expect(words, `${guide.path}#${section.id}`).toBeGreaterThanOrEqual(20);
        expect(words, `${guide.path}#${section.id}`).toBeLessThanOrEqual(55);
        expect(markdownLink.test(capsule), `${guide.path}#${section.id}`).toBe(
          false
        );
      }

      const allText = [
        guide.title,
        guide.description,
        guide.heading,
        guide.intro,
        ...guide.sections.flatMap((section) => [
          section.heading,
          section.capsule ?? "",
          ...section.paragraphs,
        ]),
      ];
      for (const line of allText) {
        expect(positionalReference.test(line), `${guide.path}: ${line}`).toBe(
          false
        );
      }

      expect(
        guide.sections.some((section) => Boolean(section.table)),
        `${guide.path} needs a scannable table`
      ).toBe(true);
      expect(
        guide.sections.some((section) => (section.venues?.length ?? 0) > 0),
        `${guide.path} needs verified venue links`
      ).toBe(true);
      expect(guide.sources.length).toBeGreaterThanOrEqual(3);
      for (const source of guide.sources) {
        expect(source.href.startsWith("https://")).toBe(true);
      }
    }
  });
});
