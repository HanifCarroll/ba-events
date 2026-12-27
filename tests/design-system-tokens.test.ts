import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..");

function readFile(rel: string): string {
  return readFileSync(path.join(repoRoot, rel), "utf8");
}

describe("BA Eventos design-system CSS token contract", () => {
  it("defines canonical typography, semantic OKLCH tokens, focus ring, and 4 page shells with zero hex literals in app.css", () => {
    const css = readFile("src/effect-ui/app.css");

    for (const token of [
      "--font-sans",
      "--font-display",
      "--font-mono",
      "--color-background",
      "--color-surface-recessed",
      "--color-surface-subtle",
      "--color-card",
      "--color-popover",
      "--color-surface-hover",
      "--color-secondary",
      "--color-foreground",
      "--color-foreground-soft",
      "--color-foreground-secondary",
      "--color-muted-foreground",
      "--color-ink-subtle",
      "--color-ink-faint",
      "--color-ink-dim",
      "--color-border-subtle",
      "--color-border",
      "--color-border-strong",
      "--color-input",
      "--color-primary",
      "--color-primary-foreground",
      "--color-primary-hover",
      "--color-primary-bright",
      "--color-primary-muted",
      "--color-primary-tint",
      "--color-primary-tint-subtle",
      "--color-primary-tint-hover",
      "--color-primary-tint-border",
      "--color-ring",
      "--color-accent",
      "--color-destructive",
      "--color-destructive-soft",
      "--color-warning",
      "--color-warning-surface",
      "--color-warning-border",
      "--color-field",
      "--color-field-foreground",
      "--color-flyer-frame",
      "--color-platform-ios",
      "--radius-sm",
      "--radius-md",
      "--radius-lg",
      "--radius-xl",
      "--radius-2xl",
      "--radius-pill",
      "--shadow-flyer",
      "--shadow-floating",
    ]) {
      expect(css).toContain(`${token}:`);
    }

    for (const shell of [
      ".ba-shell-narrow",
      ".ba-shell-reading",
      ".ba-shell-detail",
      ".ba-shell-wide",
      ".ba-focus-ring",
    ]) {
      expect(css).toContain(shell);
    }

    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });

  it("keeps legacy src/app.css retired", () => {
    expect(existsSync(path.join(repoRoot, "src/app.css"))).toBe(false);
  });

  it("keeps Atlas screenshot readiness aligned with --color-background", () => {
    const screenshotHelper = readFile("tests/atlas/screenshot.mjs");
    expect(screenshotHelper).toContain(
      'getPropertyValue("--color-background")'
    );
    expect(screenshotHelper).not.toContain('getPropertyValue("--background")');
  });

  it("keeps DESIGN.md, Elyx manifest, and Elyx color tokens mathematically aligned with app.css", () => {
    const designDoc = readFile("DESIGN.md");
    const css = readFile("src/effect-ui/app.css");
    const elyxColors = readFile("docs/design/tokens/colors.elyx");

    expect(designDoc).toContain("src/effect-ui/app.css");
    expect(designDoc).toContain("baeventos/no-raw-design-colors");
    expect(designDoc).toContain("ba-shell-wide");
    expect(existsSync(path.join(repoRoot, "elyx.json"))).toBe(true);
    expect(
      existsSync(path.join(repoRoot, "docs/design/tokens/lengths.elyx"))
    ).toBe(true);

    const oklchToSrgbPct = (
      L: number,
      C: number,
      H: number,
      alpha: number
    ): readonly [number, number, number, number] => {
      const hRad = (H * Math.PI) / 180;
      const a = C * Math.cos(hRad);
      const b = C * Math.sin(hRad);
      const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
      const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
      const s_ = L - 0.0894841775 * a - 1.291485548 * b;
      const l = l_ ** 3;
      const m = m_ ** 3;
      const s = s_ ** 3;
      const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
      const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
      const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
      const enc = (c: number) => {
        const clamped = Math.max(0, Math.min(1, c));
        return clamped <= 0.0031308
          ? 12.92 * clamped
          : 1.055 * clamped ** (1 / 2.4) - 0.055;
      };
      return [enc(lr) * 100, enc(lg) * 100, enc(lb) * 100, alpha * 100];
    };

    const cssTokens = new Map<
      string,
      readonly [number, number, number, number]
    >();
    for (const match of css.matchAll(
      /--color-([a-z0-9-]+):\s*oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\);/g
    )) {
      const name = match[1];
      if (!name) continue;
      cssTokens.set(
        name,
        oklchToSrgbPct(
          Number(match[2]),
          Number(match[3]),
          Number(match[4]),
          match[5] !== undefined ? Number(match[5]) : 1
        )
      );
    }

    const elyxEntries = [
      ...elyxColors.matchAll(/^\s*([a-z][a-z0-9-]*):\s*(.+?),?\s*$/gm),
    ];
    expect(elyxEntries.length).toBeGreaterThan(30);
    for (const [, tokenName, rawValue] of elyxEntries) {
      if (!tokenName || !rawValue) continue;
      const cssRgba = cssTokens.get(tokenName);
      expect(cssRgba, `app.css missing --color-${tokenName}`).toBeDefined();
      if (!cssRgba) continue;

      const value = rawValue.trim();
      let elyxRgba: readonly [number, number, number, number];
      if (value === ".white") {
        elyxRgba = [100, 100, 100, 100];
      } else {
        const rgbMatch = value.match(
          /^rgb\(\s*([\d.]+)%,\s*([\d.]+)%,\s*([\d.]+)%(?:,\s*([\d.]+)%)?\s*\)$/
        );
        expect(
          rgbMatch,
          `Unexpected Elyx value for ${tokenName}: ${value}`
        ).not.toBeNull();
        if (!rgbMatch) continue;
        elyxRgba = [
          Number(rgbMatch[1]),
          Number(rgbMatch[2]),
          Number(rgbMatch[3]),
          rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 100,
        ];
      }

      for (let i = 0; i < 4; i++) {
        expect(
          Math.abs((cssRgba[i] ?? 0) - (elyxRgba[i] ?? 0)),
          `Color channel ${i} mismatch for ${tokenName}`
        ).toBeLessThanOrEqual(1);
      }
    }
  });
});
