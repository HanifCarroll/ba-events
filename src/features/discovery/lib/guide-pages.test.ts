import { Option } from "effect";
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
  /\b(arriba|abajo|esta página|esta lista|this page|this list|listed here|above|below)\b/i;

const markdownLink = /\[[^\]\n]+\]\([^)]+\)|https?:\/\//i;

describe("bilingual Content Capsule guides", () => {
  it("defines 6 paired ES/EN guides with compliant titles, descriptions, and alternates", () => {
    expect(guidePaths).toHaveLength(6);

    for (const path of guidePaths) {
      const guideOption = getGuideByPath(path);
      expect(Option.isSome(guideOption)).toBe(true);
      if (Option.isNone(guideOption)) continue;
      const guide = guideOption.value;

      expect(guide.title.length).toBeLessThanOrEqual(65);
      expect(guide.description.length).toBeLessThanOrEqual(150);
      expect(discoveryLocale(guide.path)).toBe(guide.lang);

      const alternate = discoveryAlternate(guide.path);
      expect(alternate?.href).toBe(guide.alternatePath);
      expect(guidePages[guide.alternatePath].alternatePath).toBe(guide.path);

      const byHub = getGuideByParentHub(guide.parentHub.href);
      expect(Option.isSome(byHub) ? byHub.value.path : null).toBe(guide.path);
      expect(getRelatedGuides(guide)).toHaveLength(2);
    }

    expect(Option.isNone(getGuideByPath("/guia/inexistente"))).toBe(true);
    expect(Option.isNone(getGuideByPath("toString"))).toBe(true);
    expect(Option.isNone(getGuideByParentHub("/agenda/inexistente"))).toBe(
      true
    );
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
        guide.parentHub.hubBannerTitle,
        guide.parentHub.hubBannerCopy,
        ...guide.sections.flatMap((section) => [
          section.heading,
          section.capsule ?? "",
          ...section.paragraphs,
          ...(section.table
            ? [
                section.table.caption,
                ...section.table.columns,
                ...section.table.rows.flatMap((row) =>
                  row.map((cell) => cell.text)
                ),
              ]
            : []),
          ...(section.venues
            ? section.venues.flatMap((venue) => [venue.name, venue.note])
            : []),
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
