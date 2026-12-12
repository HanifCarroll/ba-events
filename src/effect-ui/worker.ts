import { handler } from "#effect-ui-server";

import { checkRequestSecurity } from "./server/security.ts";

interface WebWorkerEnv {
  readonly CANONICAL_HOST?: string;
}

export default {
  async fetch(request: Request, env: WebWorkerEnv): Promise<Response> {
    const blocked = checkRequestSecurity(request, {
      env,
      canonicalHost: env.CANONICAL_HOST,
      skipCsrf: true,
    });
    if (blocked) return blocked;
    return handler(request);
  },
};
