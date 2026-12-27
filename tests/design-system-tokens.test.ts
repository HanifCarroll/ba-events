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

  it("keeps DESIGN.md and the Elyx project manifest present", () => {
    const designDoc = readFile("DESIGN.md");
    expect(designDoc).toContain("src/effect-ui/app.css");
    expect(designDoc).toContain("baeventos/no-raw-design-colors");
    expect(designDoc).toContain("ba-shell-wide");
    expect(existsSync(path.join(repoRoot, "elyx.json"))).toBe(true);
    expect(
      existsSync(path.join(repoRoot, "docs/design/tokens/colors.elyx"))
    ).toBe(true);
    expect(
      existsSync(path.join(repoRoot, "docs/design/tokens/lengths.elyx"))
    ).toBe(true);
  });
});
