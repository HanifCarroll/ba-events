import * as Context from "effect/Context";

import { handler } from "#effect-ui-server";

import { checkRequestSecurity } from "./server/security.ts";
import { BaEventosWorkerEnv, type WorkerBindingsEnv } from "./worker-env.ts";

export default {
  async fetch(request: Request, env: WorkerBindingsEnv): Promise<Response> {
    const blocked = checkRequestSecurity(request, {
      env,
      canonicalHost: env.CANONICAL_HOST,
      skipCsrf: true,
    });
    if (blocked) return blocked;
    return handler(request, Context.make(BaEventosWorkerEnv, env));
  },
};
