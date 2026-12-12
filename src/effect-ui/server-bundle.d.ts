export const handler: (
  request: Request,
  context?: unknown
) => Promise<Response>;
export const dispose: () => Promise<void>;
export const prerender: () => Promise<ReadonlyArray<string>>;
