import { runJsonFixture } from "../../../../../tests/support/run-fixture.ts";

export function runAgentFixture<T = Record<string, unknown>>(
  script: URL,
  ...args: string[]
): T {
  return runJsonFixture<T>(
    script,
    args,
    { AI_API_KEY: "test-only-key", LANGFUSE_TRACING_ENABLED: "false" },
    15_000
  );
}
