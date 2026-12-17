import { runJsonFixture } from "../../../../../tests/support/run-fixture.ts";

// oxlint-disable-next-line typescript/no-explicit-any -- fixture tests read heterogeneous JSON payloads from isolated subprocess scripts
export function runAgentFixture(script: URL, ...args: string[]): any {
  return runJsonFixture(
    script,
    args,
    { AI_API_KEY: "test-only-key", LANGFUSE_TRACING_ENABLED: "false" },
    15_000
  );
}
