import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    "src/lib/paraglide/**",
    ".agents/traits/**",
    "migrations/**",
    "openspec/**",
    "atlas/**",
    "docs/**",
    "scripts/instagram-intake-agent/**",
    "**/*.md",
    "**/*.sql",
    "**/*.jsonc",
  ],
});
