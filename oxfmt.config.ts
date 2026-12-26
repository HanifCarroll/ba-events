import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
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
