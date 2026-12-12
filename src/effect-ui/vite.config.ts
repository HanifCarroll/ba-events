import path from "node:path";

import { DevToolsVite } from "@effect/ui-devtools/node";
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const isAlchemyCloudflare =
  process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED === "1";

export default defineConfig(({ command }) => ({
  publicDir: "../../static",
  ...(!isAlchemyCloudflare ? { build: { outDir: "dist/client" } } : {}),
  resolve: {
    alias: {
      "$app/env": path.resolve(import.meta.dirname, "shims/app-env.ts"),
    },
  },
  environments: {
    ssr: {
      build: {
        rolldownOptions: {
          external: [/^cloudflare:/],
        },
      },
    },
  },
  plugins: [
    tailwindcss(),
    htmlServer({
      entry: "/entry.server.ts",
      serverOutDir: "dist/server",
    }),
    ...(command === "serve" ? [DevToolsVite.plugin()] : []),
  ],
}));
