import fs from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

import { DevToolsVite } from "@effect/ui-devtools/node";
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite";
import tailwindcss from "@tailwindcss/vite";
import { build as viteBuild, loadEnv, type Plugin } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

import {
  ALL_TEST_INCLUDES,
  D1_TEST_FILES,
  UNIT_ISOLATED_TEST_FILES,
} from "./tests/support/vitest-projects.ts";

// Populate missing local environment variables for running Vite directly.
for (const [key, value] of Object.entries(
  loadEnv(process.env.NODE_ENV ?? "development", process.cwd(), "")
)) {
  process.env[key] ??= value;
}

const isAlchemyCloudflare =
  process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED === "1";
const isVitest = process.env.VITEST === "true";

const VIRTUAL_WORKER_ID = "virtual:ba-events/effect-ui-worker";
const RESOLVED_VIRTUAL_WORKER_ID = `\0${VIRTUAL_WORKER_ID}`;

function alchemyEffectUiWorkerFix(): Plugin {
  return {
    name: "ba-events:alchemy-effect-ui-worker-fix",
    config(config) {
      const input = config.environments?.ssr?.build?.rolldownOptions?.input;
      if (
        typeof input === "object" &&
        input !== null &&
        !Array.isArray(input) &&
        "index" in input &&
        input.index === "virtual:@effect/ui/server"
      ) {
        Object.assign(input, { index: VIRTUAL_WORKER_ID });
        return {
          build: { outDir: "dist" },
          environments: { client: { build: { outDir: "dist/client" } } },
        };
      }
      return {};
    },
    resolveId: (id) =>
      id === VIRTUAL_WORKER_ID ? RESOLVED_VIRTUAL_WORKER_ID : null,
    load: (id) =>
      id === RESOLVED_VIRTUAL_WORKER_ID
        ? [
            'import * as Context from "effect/Context";',
            'import { handler } from "virtual:@effect/ui/server";',
            'import { checkRequestSecurity } from "/src/effect-ui/server/security.ts";',
            'import { workerEnvStorage } from "/src/effect-ui/server/worker-context.ts";',
            'import { BaEventosWorkerEnv } from "/src/effect-ui/worker-env.ts";',
            'import { withRequestBindings } from "/src/shared/lib/db/request-bindings.server.ts";',
            'export * from "virtual:@effect/ui/server";',
            "export default {",
            "  async fetch(request, env) {",
            "    const safeEnv = env ?? {};",
            "    const blocked = checkRequestSecurity(request, {",
            "      env: safeEnv,",
            "      canonicalHost: safeEnv.CANONICAL_HOST,",
            "      skipCsrf: true,",
            "    });",
            "    if (blocked) return blocked;",
            "    const response = await workerEnvStorage.run(safeEnv, () =>",
            "      withRequestBindings(safeEnv, () =>",
            "        handler(request, Context.make(BaEventosWorkerEnv, safeEnv))",
            "      )",
            "    );",
            "    if (response.status === 404 && safeEnv.ASSETS) {",
            "      const asset = await safeEnv.ASSETS.fetch(request);",
            "      if (asset.status !== 404) return asset;",
            "    }",
            "    return response;",
            "  },",
            "};",
          ].join("\n")
        : null,
  };
}

function baEventosServiceWorker(): Plugin {
  const swEntry = path.resolve(
    import.meta.dirname,
    "src/effect-ui/service-worker.ts"
  );
  return {
    name: "ba-events-service-worker",
    configureServer(server) {
      server.middlewares.use("/service-worker.js", (_req, res, next) => {
        void (async () => {
          try {
            const transformed = await server.transformRequest(
              "/src/effect-ui/service-worker.ts"
            );
            if (transformed) {
              res.setHeader("Content-Type", "application/javascript");
              res.setHeader("Cache-Control", "no-store");
              res.end(transformed.code);
              return;
            }
            const raw = await fs.promises.readFile(swEntry, "utf8");
            res.setHeader("Content-Type", "application/javascript");
            res.end(raw);
          } catch (error) {
            next(error);
          }
        })();
      });
    },
    async writeBundle(outputOptions) {
      if (this.environment.name !== "client" || !outputOptions.dir) return;
      await viteBuild({
        configFile: false,
        logLevel: "warn",
        build: {
          write: true,
          emptyOutDir: false,
          outDir: outputOptions.dir,
          lib: {
            entry: swEntry,
            formats: ["es"],
            fileName: () => "service-worker.js",
          },
        },
      });
    },
  };
}

function baEventosLocalDevBindings(): Plugin {
  return {
    name: "ba-events-local-dev-bindings",
    configureServer(server) {
      let bindingsPromise:
        | Promise<{
            readonly env: unknown;
            readonly dispose: () => Promise<void>;
          }>
        | undefined;
      const ensureBindings = () => {
        if (!bindingsPromise) {
          bindingsPromise = import("./scripts/local-dev-bindings.ts")
            .then(async ({ createLocalDevBindings }) => {
              const local = await createLocalDevBindings();
              (
                globalThis as { __baEventosTestEnv?: unknown }
              ).__baEventosTestEnv = local.env;
              return local;
            })
            .catch((error) => {
              bindingsPromise = undefined;
              throw error;
            });
        }
        return bindingsPromise;
      };
      server.middlewares.use((_req, _res, next) => {
        void (async () => {
          try {
            await ensureBindings();
            next();
          } catch (error) {
            next(error);
          }
        })();
      });
      server.httpServer?.once("close", () => {
        if (!bindingsPromise) return;
        void bindingsPromise
          .then((local) => local.dispose())
          .catch(() => undefined);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  publicDir: "static",
  ...(!isAlchemyCloudflare ? { build: { outDir: "dist/client" } } : {}),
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
    ...(isVitest
      ? [
          {
            name: "vitest-cloudflare-workers-stub",
            resolveId(id: string) {
              if (id === "cloudflare:workers") return "\0cloudflare:workers";
              return undefined;
            },
            load(id: string) {
              if (id === "\0cloudflare:workers")
                return "export const env = undefined;";
              return undefined;
            },
          },
        ]
      : [
          ...(command === "serve" &&
          !isAlchemyCloudflare &&
          process.env.BA_DEV_NO_SEED !== "1"
            ? [baEventosLocalDevBindings()]
            : []),
          htmlServer({
            entry: "/src/effect-ui/entry.server.ts",
            serverOutDir: "dist/server",
          }),
          baEventosServiceWorker(),
          ...(isAlchemyCloudflare ? [alchemyEffectUiWorkerFix()] : []),
          ...(command === "serve" ? [DevToolsVite.plugin()] : []),
        ]),
  ],
  test: {
    maxWorkers: process.env.CI ? 4 : Math.min(availableParallelism(), 8),
    expect: { requireAssertions: true },
    projects: [
      {
        extends: "./vite.config.ts",
        test: {
          name: "unit",
          environment: "node",
          isolate: false,
          include: ALL_TEST_INCLUDES,
          exclude: [
            ...configDefaults.exclude,
            ...D1_TEST_FILES,
            ...UNIT_ISOLATED_TEST_FILES,
          ],
        },
      },
      {
        extends: "./vite.config.ts",
        test: {
          name: "unit-isolated",
          environment: "node",
          isolate: true,
          include: UNIT_ISOLATED_TEST_FILES,
        },
      },
      {
        extends: "./vite.config.ts",
        test: {
          name: "d1",
          environment: "node",
          isolate: true,
          globalSetup: ["./tests/support/d1-global-setup.ts"],
          include: D1_TEST_FILES,
        },
      },
    ],
  },
}));
