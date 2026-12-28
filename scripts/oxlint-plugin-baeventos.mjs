/**
 * Custom Oxlint JS plugin enforcing BA Eventos architecture boundaries,
 * layer direction, override hygiene, and test discipline.
 */

import path from "node:path";

const BROWSER_UI_SEGMENTS = [
  "/src/effect-ui/pages/",
  "/src/effect-ui/components/",
  "/src/effect-ui/services/",
];
const CORE_DOMAIN_SEGMENTS = ["/src/shared/lib/search/"];
const CORE_FEATURE_LIB_RE = /\/src\/features\/[^/]+\/lib\//;
const FORBIDDEN_VENDORS_IN_CORE = [
  "@ai-sdk/",
  "better-auth",
  "@cloudflare/playwright",
];
const GLOBAL_DB_HELPERS = new Set([
  "useCloudflareBindings",
  "cloudflareSearchBackend",
  "useD1Binding",
  "boundD1",
  "readPublicD1",
  "requireD1",
]);

const ALIAS_TO_SRC = [
  ["#shared/", "src/shared/"],
  ["#features/", "src/features/"],
  ["#effect-ui/", "src/effect-ui/"],
  ["#lib/", "src/lib/"],
];

function normalizeFilename(context) {
  const raw =
    typeof context.filename === "string"
      ? context.filename
      : typeof context.getFilename === "function"
        ? context.getFilename()
        : "";
  return raw.replaceAll("\\", "/");
}

function isTestFile(filename) {
  return /\.(test|spec|test-d|spec-d)\.[cm]?[jt]sx?$/.test(filename);
}

function isNonProductionFile(relFromRepo) {
  if (isTestFile(relFromRepo)) return true;
  if (relFromRepo.startsWith("src/effect-ui/stories/")) return true;
  if (relFromRepo.includes("/fixtures/") || relFromRepo.includes("/__tests__/"))
    return true;
  const base = path.posix.basename(relFromRepo);
  if (base.startsWith("fake-")) return true;
  if (
    relFromRepo.endsWith(".fixture.ts") ||
    relFromRepo.endsWith("-fixture.ts") ||
    relFromRepo.endsWith(".fixture.mjs") ||
    relFromRepo.endsWith(".d.ts")
  ) {
    return true;
  }
  return false;
}

function extractSrcRelPath(filename) {
  const idx = filename.lastIndexOf("/src/");
  if (idx !== -1) return filename.slice(idx + 1);
  if (filename.startsWith("src/")) return filename;
  return null;
}

function resolveImportToSrcRelPath(fromSrcRel, sourceValue) {
  if (typeof sourceValue !== "string") return null;
  if (sourceValue === "#lib") return "src/lib/index.ts";
  if (sourceValue === "#effect-ui-server")
    return "src/effect-ui/server/index.ts";

  for (const [alias, target] of ALIAS_TO_SRC) {
    if (sourceValue.startsWith(alias)) {
      return path.posix.normalize(target + sourceValue.slice(alias.length));
    }
  }

  if (sourceValue.startsWith(".")) {
    const resolved = path.posix.normalize(
      path.posix.join(path.posix.dirname(fromSrcRel), sourceValue)
    );
    return resolved.startsWith("src/") ? resolved : null;
  }

  return null;
}

/**
 * Classifies a production `src/...` path into its architectural module,
 * layer (0..4), and strict intra-layer DAG rank.
 *
 * Cross-module imports must satisfy:
 *   from.layer > to.layer || (from.layer === to.layer && from.rank > to.rank)
 */
function classifySrcModule(rel) {
  if (!rel || !rel.startsWith("src/")) return null;
  if (isNonProductionFile(rel)) return null;

  const parts = rel.split("/");
  const top = parts[1];

  if (
    top === "chat-delivery-worker" ||
    top === "jobs-worker" ||
    top === "mcp-worker" ||
    top === "telegram-worker"
  ) {
    return { id: top, layer: 4, rank: 0 };
  }

  if (top === "lib") {
    return { id: "shared-core", layer: 0, rank: 2 };
  }

  if (top === "shared") {
    const sub = parts[2];
    if (sub === "copy") return { id: "shared-copy", layer: 0, rank: 0 };
    if (sub === "domain") return { id: "shared-domain", layer: 0, rank: 1 };
    if (sub === "config") return { id: "shared-core", layer: 0, rank: 2 };
    if (sub === "contracts")
      return { id: "shared-contracts", layer: 0, rank: 3 };
    if (sub === "runtime") return { id: "shared-runtime", layer: 1, rank: 4 };
    if (sub === "lib") {
      if (parts.length === 4) return { id: "shared-core", layer: 0, rank: 2 };
      const sub2 = parts[3];
      if (
        sub2 === "utils" ||
        sub2 === "pwa" ||
        sub2 === "http" ||
        sub2 === "browser"
      ) {
        return { id: "shared-core", layer: 0, rank: 2 };
      }
      if (sub2 === "effect" || sub2 === "feedback") {
        return { id: "shared-effect", layer: 1, rank: 0 };
      }
      if (sub2 === "client-db") {
        return { id: "shared-client-db", layer: 1, rank: 0 };
      }
      if (sub2 === "search") return { id: "shared-search", layer: 1, rank: 1 };
      if (sub2 === "ai") return { id: "shared-ai", layer: 1, rank: 1 };
      if (sub2 === "db") return { id: "shared-db", layer: 1, rank: 2 };
      if (sub2 === "background") {
        return { id: "shared-background", layer: 1, rank: 3 };
      }
    }
    return null;
  }

  if (top === "features") {
    const feat = parts[2];
    if (feat === "auth") return { id: "feature-auth", layer: 2, rank: 0 };
    if (feat === "events") return { id: "feature-events", layer: 2, rank: 0 };
    if (feat === "discovery") {
      return { id: "feature-discovery", layer: 2, rank: 1 };
    }
    if (feat === "newsletter") {
      return { id: "feature-newsletter", layer: 2, rank: 1 };
    }
    if (feat === "sitemap") return { id: "feature-sitemap", layer: 2, rank: 2 };
    if (feat === "chat") return { id: "feature-chat", layer: 2, rank: 2 };
    if (feat === "telegram") {
      return { id: "feature-telegram", layer: 3, rank: 1 };
    }
    if (feat === "instagram-publisher") {
      return { id: "feature-instagram-publisher", layer: 3, rank: 1 };
    }
    if (feat === "import") {
      const sub = parts[3];
      if (sub === "scrapers") {
        return { id: "feature-import-scrapers", layer: 2, rank: 0 };
      }
      if (sub === "intake") {
        return { id: "feature-import-intake", layer: 2, rank: 2 };
      }
      if (
        sub === "core" ||
        sub === "config" ||
        sub === "adapters" ||
        sub === "api"
      ) {
        return { id: "feature-import-core", layer: 2, rank: 1 };
      }
    }
    return null;
  }

  if (top === "effect-ui") {
    const sub = parts[2];
    if (sub === "api") return { id: "web-contracts", layer: 3, rank: 0 };
    if (
      sub === "worker.ts" ||
      sub === "worker-env.ts" ||
      sub === "entry.server.ts" ||
      sub === "server"
    ) {
      return { id: "web-worker", layer: 4, rank: 0 };
    }
    if (
      sub === "App.ts" ||
      sub === "entry.client.ts" ||
      sub === "service-worker.ts" ||
      sub === "routes.ts" ||
      sub === "i18n.ts" ||
      sub === "services" ||
      sub === "components" ||
      sub === "pages"
    ) {
      return { id: "web-ui", layer: 3, rank: 1 };
    }
    return null;
  }

  return null;
}

const BROWSER_UI_FILES = [
  "/src/effect-ui/App.ts",
  "/src/effect-ui/entry.client.ts",
  "/src/effect-ui/service-worker.ts",
  "/src/effect-ui/routes.ts",
  "/src/effect-ui/i18n.ts",
];

function isBrowserUiFile(filename) {
  if (isTestFile(filename)) return false;
  if (BROWSER_UI_FILES.some((suffix) => filename.endsWith(suffix))) return true;
  return BROWSER_UI_SEGMENTS.some((segment) => filename.includes(segment));
}

function isCoreDomainFile(filename) {
  if (isTestFile(filename)) return false;
  if (filename.endsWith(".server.ts")) return false;
  return (
    CORE_DOMAIN_SEGMENTS.some((segment) => filename.includes(segment)) ||
    CORE_FEATURE_LIB_RE.test(filename)
  );
}

const plugin = {
  meta: {
    name: "baeventos",
  },
  rules: {
    "no-layer-inversion": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Enforce strictly downward layered architecture (L4 -> L3 -> L2 -> L1 -> L0) and acyclic intra-layer module direction.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        const fromRel = extractSrcRelPath(filename);
        const fromMod = classifySrcModule(fromRel);
        if (!fromRel || !fromMod) return {};

        const checkSource = (node, sourceValue) => {
          const toRel = resolveImportToSrcRelPath(fromRel, sourceValue);
          const toMod = classifySrcModule(toRel);
          if (!toMod || toMod.id === fromMod.id) return;

          if (fromMod.layer < toMod.layer) {
            context.report({
              node,
              message: `Layer inversion: "${fromMod.id}" (L${fromMod.layer}) must not import "${toMod.id}" (L${toMod.layer}) via "${sourceValue}". Promote shared contracts/domain logic downward instead.`,
            });
            return;
          }

          if (fromMod.layer === toMod.layer && fromMod.rank <= toMod.rank) {
            context.report({
              node,
              message: `Intra-layer cycle/direction violation: "${fromMod.id}" (L${fromMod.layer}) must not import "${toMod.id}" (L${toMod.layer}) via "${sourceValue}".`,
            });
          }
        };

        return {
          ImportDeclaration(node) {
            checkSource(node.source, node.source?.value);
          },
          ExportNamedDeclaration(node) {
            if (!node.source) return;
            checkSource(node.source, node.source?.value);
          },
          ExportAllDeclaration(node) {
            checkSource(node.source, node.source?.value);
          },
          ImportExpression(node) {
            if (node.source?.type === "Literal") {
              checkSource(node.source, node.source.value);
            }
          },
          TSImportType(node) {
            const lit =
              node.argument?.type === "TSLiteralType"
                ? node.argument.literal
                : node.source;
            if (lit?.type === "Literal" && typeof lit.value === "string") {
              checkSource(lit, lit.value);
            }
          },
        };
      },
    },

    "no-browser-server-imports": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Browser UI modules must not import server-only modules (*.server.ts, src/shared/lib/db/*, or src/effect-ui/server/*).",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        if (!isBrowserUiFile(filename)) return {};

        const checkSource = (node, sourceValue) => {
          if (typeof sourceValue !== "string") return;
          if (
            /\.server(\.[cm]?[jt]s)?$/.test(sourceValue) ||
            sourceValue.includes("/effect-ui/server/") ||
            sourceValue.includes("/server/BaEventosServerLive") ||
            sourceValue.includes("#effect-ui-server") ||
            sourceValue.includes("#shared/lib/db/") ||
            sourceValue.includes("/shared/lib/db/")
          ) {
            context.report({
              node,
              message: `Browser UI module must not import server-only module "${sourceValue}". Use a shared contract, client-db store, or RPC/HTTP client instead.`,
            });
          }
        };

        return {
          ImportDeclaration(node) {
            if (node.importKind === "type") return;
            checkSource(node.source, node.source?.value);
          },
          ExportNamedDeclaration(node) {
            if (node.exportKind === "type" || !node.source) return;
            checkSource(node.source, node.source?.value);
          },
          ExportAllDeclaration(node) {
            if (node.exportKind === "type" || !node.source) return;
            checkSource(node.source, node.source?.value);
          },
          ImportExpression(node) {
            if (node.source?.type === "Literal") {
              checkSource(node.source, node.source.value);
            }
          },
        };
      },
    },

    "no-vendor-in-core": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Core domain modules must not import concrete provider SDKs directly; keep provider adapters at the edge.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        if (!isCoreDomainFile(filename)) return {};

        return {
          ImportDeclaration(node) {
            if (node.importKind === "type") return;
            const value = node.source?.value;
            if (typeof value !== "string") return;
            if (
              FORBIDDEN_VENDORS_IN_CORE.some(
                (vendor) => value === vendor || value.startsWith(vendor)
              )
            ) {
              context.report({
                node: node.source,
                message: `Core domain module must not import provider SDK "${value}" directly. Depend on an Effect service port instead.`,
              });
            }
          },
        };
      },
    },

    "no-global-db-bindings": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow mutable isolate-global D1/Vectorize binding helpers; supply Db and Vectorize through Effect Layers.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        if (
          filename.endsWith("/src/shared/lib/db/search-bindings.server.ts") ||
          filename.endsWith("/src/shared/lib/db/d1-binding.server.ts")
        ) {
          return {};
        }

        const allowTestHelper =
          isTestFile(filename) ||
          filename.includes("/tests/") ||
          filename.includes("/evals/") ||
          filename.includes("/scripts/");

        return {
          ImportSpecifier(node) {
            const imported = node.imported?.name;
            if (imported && GLOBAL_DB_HELPERS.has(imported)) {
              context.report({
                node,
                message: `Do not import mutable global binding helper "${imported}". Supply Db/Vectorize via Effect Layers or request context.`,
              });
            }
            if (imported === "bindTestRequestBindings" && !allowTestHelper) {
              context.report({
                node,
                message:
                  'Do not import "bindTestRequestBindings" in production modules. Use withRequestBindings / withRequestBindingsEffect or Effect Db layers instead.',
              });
            }
          },
        };
      },
    },

    "no-effect-run-in-tests": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Use @effect/vitest (it.effect / it.layer) instead of calling Effect.runPromise/runSync/runFork inside test files.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        if (!isTestFile(filename)) return {};

        return {
          CallExpression(node) {
            const callee = node.callee;
            if (
              callee?.type === "MemberExpression" &&
              callee.object?.type === "Identifier" &&
              callee.object.name === "Effect" &&
              callee.property?.type === "Identifier" &&
              (callee.property.name === "runPromise" ||
                callee.property.name === "runSync" ||
                callee.property.name === "runFork")
            ) {
              context.report({
                node,
                message: `Use @effect/vitest (it.effect / it.layer) instead of Effect.${callee.property.name} in test files.`,
              });
            }
          },
        };
      },
    },

    "no-test-landmines": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow flaky test landmines: global testTimeout/hookTimeout, runner retries, flakyTest, and raw setTimeout sleeps in tests.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        const isConfig = filename.endsWith("/vite.config.ts");
        const isTest = isTestFile(filename);
        if (!isConfig && !isTest) return {};

        return {
          Property(node) {
            const keyName =
              node.key?.type === "Identifier"
                ? node.key.name
                : node.key?.type === "Literal"
                  ? String(node.key.value)
                  : null;
            if (!keyName) return;

            if (
              isConfig &&
              (keyName === "testTimeout" || keyName === "hookTimeout")
            ) {
              context.report({
                node,
                message: `Avoid global ${keyName} in vite.config.ts; keep test timeouts explicit per slow integration test only.`,
              });
            }
            if (
              isTest &&
              keyName === "retry" &&
              node.value?.type === "Literal" &&
              typeof node.value.value === "number" &&
              node.value.value > 0
            ) {
              context.report({
                node,
                message:
                  "Do not mask flaky tests with Vitest retry > 0; fix the nondeterminism instead.",
              });
            }
          },
          CallExpression(node) {
            if (!isTest) return;
            const callee = node.callee;
            if (callee?.type === "Identifier" && callee.name === "flakyTest") {
              context.report({
                node,
                message:
                  "Do not wrap tests in flakyTest; make the test deterministic.",
              });
            }
          },
        };
      },
    },

    "require-override-reason": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Every oxlint-disable directive must include a `-- <reason>` explanation.",
        },
        schema: [],
      },
      create(context) {
        const sourceCode = context.sourceCode ?? context.getSourceCode?.();
        if (!sourceCode || typeof sourceCode.getAllComments !== "function") {
          return {};
        }

        return {
          Program() {
            for (const comment of sourceCode.getAllComments()) {
              const text = String(comment.value ?? "").trim();
              if (!/^oxlint-disable(?:-next-line|-line)?\b/.test(text)) {
                continue;
              }
              const parts = text.split("--");
              if (
                parts.length < 2 ||
                parts.slice(1).join("--").trim().length < 4
              ) {
                context.report({
                  loc: comment.loc,
                  message:
                    "oxlint-disable directive requires a reason after `--` (for example: `// oxlint-disable-next-line <rule> -- <reason>`).",
                });
              }
            }
          },
        };
      },
    },

    "no-raw-design-colors": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow raw Tailwind palette color utilities and arbitrary hex color utilities in Effect UI runtime files so all screens use semantic @theme tokens.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        const rel = extractSrcRelPath(filename);
        if (
          !rel ||
          !rel.startsWith("src/effect-ui/") ||
          isNonProductionFile(rel)
        ) {
          return {};
        }

        const COLOR_PREFIX =
          "(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|accent|caret|outline|divide|shadow|from|via|to|placeholder|decoration)";
        const RAW_PALETTE_RE = new RegExp(
          `\\b${COLOR_PREFIX}-(?:amber|emerald|green|yellow|red|rose|orange|blue|sky|indigo|violet|purple|pink|fuchsia|lime|teal|cyan|slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe)-\\d{2,3}\\b`
        );
        const ARBITRARY_COLOR_RE = new RegExp(
          `\\b${COLOR_PREFIX}-\\[(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\\([^\\]]+\\))\\]`
        );

        function checkText(node, value) {
          if (typeof value !== "string") return;
          const rawMatch = value.match(RAW_PALETTE_RE);
          if (rawMatch) {
            context.report({
              node,
              message: `Avoid raw Tailwind palette color "${rawMatch[0]}" in Effect UI. Fix: use semantic @theme tokens from src/effect-ui/app.css (for example text-primary, bg-card, text-warning, text-destructive).`,
            });
            return;
          }
          const arbitraryMatch = value.match(ARBITRARY_COLOR_RE);
          if (arbitraryMatch) {
            context.report({
              node,
              message: `Avoid arbitrary color utility "${arbitraryMatch[0]}" in Effect UI. Fix: use a semantic @theme token from src/effect-ui/app.css.`,
            });
          }
        }

        return {
          Literal(node) {
            if (typeof node.value === "string") {
              checkText(node, node.value);
            }
          },
          TemplateElement(node) {
            checkText(node, node.value?.cooked ?? node.value?.raw ?? "");
          },
        };
      },
    },

    "no-module-level-mutable-state": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Disallow top-level let/var declarations in server/Worker runtime modules because module state leaks across requests.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        const rel = extractSrcRelPath(filename);
        if (!rel || isNonProductionFile(rel)) return {};
        const isServerWorkerRuntime =
          rel.startsWith("src/effect-ui/server/") ||
          rel === "src/effect-ui/worker.ts" ||
          rel === "src/effect-ui/entry.server.ts" ||
          rel.startsWith("src/chat-delivery-worker/") ||
          rel.startsWith("src/jobs-worker/") ||
          rel.startsWith("src/mcp-worker/") ||
          rel.startsWith("src/telegram-worker/") ||
          rel.startsWith("src/shared/runtime/") ||
          rel.startsWith("src/shared/lib/db/");
        if (!isServerWorkerRuntime) return {};
        // Test-only ambient binding hook lives in request-bindings.server.ts.
        if (rel === "src/shared/lib/db/request-bindings.server.ts") return {};
        return {
          VariableDeclaration(node) {
            if (node.kind !== "let" && node.kind !== "var") return;
            const parent = node.parent;
            const isTopLevel =
              parent?.type === "Program" ||
              (parent?.type === "ExportNamedDeclaration" &&
                parent.parent?.type === "Program");
            if (!isTopLevel) return;
            context.report({
              node,
              message:
                "Top-level mutable state leaks across Worker requests and isolates. Use const, request-scoped AsyncLocalStorage/Layer, or Effect Ref instead.",
            });
          },
        };
      },
    },

    "effect-try-needs-catch": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Require Effect.try and Effect.tryPromise to pass { try, catch } with an explicit error mapper in runtime files.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        const rel = extractSrcRelPath(filename);
        if (!rel || isNonProductionFile(rel)) return {};
        return {
          CallExpression(node) {
            if (
              node.callee?.type !== "MemberExpression" ||
              node.callee.object?.type !== "Identifier" ||
              node.callee.object.name !== "Effect" ||
              node.callee.property?.type !== "Identifier" ||
              (node.callee.property.name !== "try" &&
                node.callee.property.name !== "tryPromise")
            ) {
              return;
            }
            const firstArg = node.arguments[0];
            if (!firstArg) return;
            if (firstArg.type !== "ObjectExpression") {
              context.report({
                node,
                message: `Effect.${node.callee.property.name} without an explicit catch produces UnknownException. Pass { try: () => ..., catch: (cause) => ... }.`,
              });
              return;
            }
            const hasCatch = firstArg.properties.some(
              (prop) =>
                prop.type === "Property" &&
                ((prop.key?.type === "Identifier" &&
                  prop.key.name === "catch") ||
                  (prop.key?.type === "Literal" && prop.key.value === "catch"))
            );
            if (!hasCatch) {
              context.report({
                node,
                message: `Effect.${node.callee.property.name} object form requires a catch handler.`,
              });
            }
          },
        };
      },
    },

    "no-inline-bilingual-copy": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Keep bilingual UI/bot/email copy inside src/shared/copy/ instead of inline locale ternaries or { es, en } string maps.",
        },
        schema: [],
      },
      create(context) {
        const filename = normalizeFilename(context);
        const rel = extractSrcRelPath(filename);
        if (!rel || isNonProductionFile(rel)) return {};
        if (
          rel.startsWith("src/shared/copy/") ||
          rel.startsWith("src/shared/lib/background/providers/") ||
          rel.startsWith("src/features/discovery/lib/guide-pages") ||
          rel === "src/features/discovery/lib/seo-schema.ts" ||
          rel === "src/features/chat/api/agent/orchestrate.ts" ||
          rel === "src/effect-ui/i18n.ts"
        ) {
          return {};
        }

        const isLocaleToken = (str) => {
          const trimmed = str.trim();
          if (
            trimmed === "" ||
            trimmed.startsWith("/") ||
            trimmed.startsWith("https://")
          ) {
            return true;
          }
          if (/^(?:es|en)(?:[-_][A-Z]{2})?$/.test(trimmed)) return true;
          if (/^(?:h12|h23|numeric|2-digit)$/.test(trimmed)) return true;
          if (
            trimmed === "d 'de' MMM" ||
            trimmed === "MMM d" ||
            trimmed === "EEEE d 'de' MMMM" ||
            trimmed === "EEEE, MMMM d" ||
            trimmed === "d 'de' MMMM 'de' yyyy 'a las' HH:mm" ||
            trimmed === "MMMM d, yyyy, h:mm aaa"
          ) {
            return true;
          }
          return false;
        };

        const isLangComparison = (test) => {
          if (!test || test.type !== "BinaryExpression") return false;
          if (test.operator !== "===" && test.operator !== "!==") return false;
          const isLangId = (node) =>
            (node?.type === "Identifier" &&
              (node.name === "lang" || node.name === "locale")) ||
            (node?.type === "MemberExpression" &&
              node.property?.type === "Identifier" &&
              (node.property.name === "lang" ||
                node.property.name === "locale"));
          const isLocaleLit = (node) =>
            node?.type === "Literal" &&
            (node.value === "es" || node.value === "en");
          return (
            (isLangId(test.left) && isLocaleLit(test.right)) ||
            (isLangId(test.right) && isLocaleLit(test.left))
          );
        };

        const stringLit = (node) =>
          node?.type === "Literal" && typeof node.value === "string"
            ? node.value
            : null;

        return {
          ConditionalExpression(node) {
            if (!isLangComparison(node.test)) return;
            const left = stringLit(node.consequent);
            const right = stringLit(node.alternate);
            if (left === null || right === null) return;
            if (isLocaleToken(left) && isLocaleToken(right)) return;
            context.report({
              node,
              message:
                "Move inline bilingual copy into src/shared/copy/ instead of branching on lang/locale with string literals.",
            });
          },
          ObjectExpression(node) {
            const props = node.properties.filter((p) => p.type === "Property");
            if (props.length !== 2) return;
            const byKey = new Map();
            for (const prop of props) {
              const key =
                prop.key?.type === "Identifier"
                  ? prop.key.name
                  : prop.key?.type === "Literal"
                    ? String(prop.key.value)
                    : null;
              if (key) byKey.set(key, prop.value);
            }
            const esVal = stringLit(byKey.get("es"));
            const enVal = stringLit(byKey.get("en"));
            if (esVal === null || enVal === null) return;
            if (isLocaleToken(esVal) && isLocaleToken(enVal)) return;
            context.report({
              node,
              message:
                "Move inline { es, en } bilingual copy object into src/shared/copy/.",
            });
          },
        };
      },
    },
  },
};

export default plugin;
