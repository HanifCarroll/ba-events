import { forwardChatDeliveryEffect } from "#features/chat/api/delivery.server.ts";
import { parseDeliveryIdentity } from "#features/chat/lib/delivery-protocol.ts";
import { runRequestEventEffect } from "#shared/lib/effect/worker-runtime.ts";
import type { RequestEvent } from "#shared/lib/http/request-event.ts";

export const GET = (event: RequestEvent): Promise<Response> => {
  const identity = parseDeliveryIdentity(
    event.params.turnId,
    event.request.headers
  );
  return identity
    ? runRequestEventEffect(
        event,
        forwardChatDeliveryEffect(event, identity, "stream")
      )
    : Promise.resolve(new Response(null, { status: 400 }));
};
