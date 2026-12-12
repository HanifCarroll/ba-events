type ReleaseState = "owned" | "releasing" | "unconfirmed" | "released";

/** Coalesce concurrent releases, but allow a later cleanup to retry an unconfirmed release. */
export function createBrowserRelease(
  release: () => Promise<void>
): () => Promise<void> {
  let state: ReleaseState = "owned";
  let pending: Promise<void> | undefined;
  return () => {
    if (state === "released") return Promise.resolve();
    if (state === "releasing") return pending!;
    state = "releasing";
    pending = Promise.resolve()
      .then(release)
      .then(
        () => {
          state = "released";
        },
        (error: unknown) => {
          state = "unconfirmed";
          throw error;
        }
      );
    return pending;
  };
}
