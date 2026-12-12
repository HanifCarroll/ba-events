import type { ChatTiming } from "../../../features/chat/api/chat-timing.ts";

declare global {
  namespace App {
    interface Locals {
      user?: any;
      session?: any;
      chatTiming?: ChatTiming | undefined;
    }

    interface Platform {
      env?: Record<string, unknown> | undefined;
      context?:
        | {
            waitUntil: (promise: Promise<unknown>) => void;
          }
        | undefined;
      caches?:
        | {
            default: Cache;
          }
        | undefined;
    }

    interface PageState {
      selectedEvent?:
        | {
            event: { id: string };
            [key: string]: unknown;
          }
        | undefined;
      chatResponse?:
        | {
            eventId: string;
            responseId: string;
          }
        | undefined;
    }
  }
}

export {};
