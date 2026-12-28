const retryKey = (pathname: string) => `ba-preload-reload:${pathname}`;

export const reloadPageOnce = (pathname: string) => {
  const key = retryKey(pathname);
  try {
    if (sessionStorage.getItem(key) === "1") return;
    sessionStorage.setItem(key, "1");
  } catch {
    // Do not reload without a way to remember the attempt.
    return;
  }
  window.location.reload();
};

export const clearPageReloadAttempt = (pathname: string) => {
  try {
    sessionStorage.removeItem(retryKey(pathname));
  } catch {
    // Storage is optional and does not gate hydration.
  }
};
