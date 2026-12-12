import { betterAuthFor } from "#features/auth/api/better-auth.server.ts";
import { error, type RequestHandler } from "#shared/lib/http/request-event.ts";

const handle: RequestHandler = async (event) => {
  const auth = betterAuthFor(event);
  if (!auth) error(503, "Sign-in is not configured");
  return auth.handler(event.request);
};

export const GET = handle;
export const POST = handle;
