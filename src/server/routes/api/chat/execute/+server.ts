import { POST as executeChat } from "#features/chat/api/execute.server.ts";
import { verifyChatExecution } from "#features/chat/lib/delivery-protocol.ts";
import { requestChatTiming } from "#features/chat/lib/timing.ts";
import type { RequestEvent } from "#shared/lib/http/request-event.ts";

export const POST = async (event: RequestEvent): Promise<Response> => {
  const timing = requestChatTiming(event);
  timing.mark("route_entry");
  const secret = (
    event.platform as { env?: { CHAT_DELIVERY_SECRET?: string } } | undefined
  )?.env?.CHAT_DELIVERY_SECRET;
  if (!(await verifyChatExecution(event.request.headers, secret)))
    return new Response(null, { status: 404 });
  timing.mark("execution_verified");
  return executeChat(event);
};
