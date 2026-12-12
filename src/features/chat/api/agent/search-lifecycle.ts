import type { SearchRetryBoundary } from "../tools/search-retry.ts";

type SearchState = "ready" | "searching" | "succeeded";

/** One search policy per concierge turn; tool execution remains an Effect/SDK leaf. */
export function createSearchLifecycle() {
  let state: SearchState = "ready";
  let attempt = 0;
  let boundary: SearchRetryBoundary | undefined;

  return {
    begin():
      | { error: "search_already_succeeded" | "search_in_progress" }
      | { attempt: number; boundary: SearchRetryBoundary | undefined } {
      if (state === "succeeded") {
        return { error: "search_already_succeeded" } as const;
      }
      if (state === "searching") {
        return { error: "search_in_progress" } as const;
      }
      state = "searching";
      attempt += 1;
      return { attempt, boundary } as const;
    },
    complete(
      completedAttempt: number,
      found: boolean,
      nextBoundary?: SearchRetryBoundary
    ) {
      if (state !== "searching" || completedAttempt !== attempt) return;
      boundary ??= nextBoundary ? structuredClone(nextBoundary) : undefined;
      state = found ? "succeeded" : "ready";
    },
    fail(failedAttempt: number) {
      if (state !== "searching" || failedAttempt !== attempt) return;
      state = "ready";
    },
  };
}
