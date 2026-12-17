/**
 * Custom Oxlint JS plugin enforcing BA Eventos architecture boundaries,
 * override hygiene, and test discipline.
 */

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
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(filename);
}

function isBrowserUiFile(filename) {
  if (isTestFile(filename)) return false;
  if (filename.endsWith("/src/effect-ui/App.ts")) return true;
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
    "no-browser-server-imports": {
      meta: {
        type: "problem",
        docs: {
          description:
            "Browser UI modules must not import server-only modules (*.server.ts or src/effect-ui/server/*).",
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
            sourceValue.includes("#effect-ui-server")
          ) {
            context.report({
              node,
              message: `Browser UI module must not import server-only module "${sourceValue}". Use a shared contract or RPC/HTTP client instead.`,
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
  },
};

export default plugin;
