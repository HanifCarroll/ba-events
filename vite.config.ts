import { paraglideVitePlugin } from "@inlang/paraglide-js";
import adapter from "@sveltejs/adapter-cloudflare";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// Populate missing local environment variables for running Vite directly.
for (const [key, value] of Object.entries(
  loadEnv(process.env.NODE_ENV ?? "development", process.cwd(), "")
)) {
  process.env[key] ??= value;
}

export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter(),
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes("node_modules") ? undefined : true,
        experimental: { async: true },
      },
      experimental: { remoteFunctions: true },
    }),

    tailwindcss(),
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/lib/paraglide",
      emitTsDeclarations: true,
      // Cookie-based locale (no URL prefix), matching the legacy TanStack app:
      // PARAGLIDE_LOCALE cookie → Accept-Language → baseLocale (es).
      strategy: ["cookie", "preferredLanguage", "baseLocale"],
    }),
  ],
  test: {
    testTimeout: 20_000,
    ...(process.env.CI ? { maxWorkers: 3 } : {}),
    expect: { requireAssertions: true },
    projects: [
      {
        extends: "./vite.config.ts",
        test: {
          name: "server",
          environment: "node",
          include: [
            "{src,tests,scripts}/**/*.{test,spec}.{js,ts}",
            "evals/concierge/deterministic.test.ts",
          ],
          exclude: ["src/**/*.svelte.{test,spec}.{js,ts}"],
        },
      },
    ],
  },
});
