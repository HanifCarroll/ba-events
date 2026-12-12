/**
 * Shared chat state — the Svelte port of `ChatProvider.tsx` plus the
 * conversation persistence branching that lived in `useConversations.ts`.
 *
 * Per-conversation scroll memory survives route remounts through this module
 * singleton. Conversation identity and pending turns live in the URL/database.
 */

import { getAuthState } from "#features/auth/hooks/auth-context.svelte.ts";
import * as conversationsRemote from "#features/chat/api/conversations.remote.ts";
import * as generateTitleRemote from "#features/chat/api/generate-title.remote.ts";
import * as messagesRemote from "#features/chat/api/messages.remote.ts";
import type { AddMessageInput } from "#features/chat/api/messages.remote.ts";
import { getFallbackConversationTitle } from "#features/chat/lib/title.ts";
import { getGuestConversationWithMessages } from "#shared/lib/db/guest-conversations.ts";
import type { GuestConversationWithMessages } from "#shared/lib/db/guest-conversations.ts";
import type {
  ConversationListItem,
  ConversationWithMessages,
  Message,
  MessageAttachedData,
} from "#shared/lib/types.ts";
export interface PinnedChatEvent {
  id: string;
  name: string;
  starts_at: string;
  time_tba?: boolean | undefined;
  is_all_day?: boolean | undefined;
  doors_at?: string | null | undefined;
  venue_name?: string | null | undefined;
  venue_neighborhood?: string | null | undefined;
  price?: number | null | undefined;
  is_free?: boolean | undefined;
  priceAdvance?: boolean | undefined;
  payWhatYouCan?: boolean | undefined;
  image_url?: string | null | undefined;
  image_width?: number | null | undefined;
  image_height?: number | null | undefined;
}

export class ChatState {
  /**
   * Bumped after any conversation mutation (create/rename/delete/message/
   * title) so the signed-in history list re-fetches. Replaces the legacy
   * React Query `invalidateQueries({ queryKey: conversations.all })`.
   */
  conversationsVersion = $state(0);
  #conversationScrollPositions = new Map<string, number>();

  #startNewChatHandler: (() => void) | null = null;
  pinnedEvent = $state<PinnedChatEvent | null>(null);

  /** Register the handler called when `startNewChat` is invoked. */
  registerStartNewChatHandler(handler: () => void): () => void {
    this.#startNewChatHandler = handler;
    return () => {
      if (this.#startNewChatHandler === handler)
        this.#startNewChatHandler = null;
    };
  }

  /** Start a new chat session — clears messages and resets state. */
  startNewChat(): void {
    this.pinnedEvent = null;
    this.#startNewChatHandler?.();
  }

  /** Pin an event as active context for the next blank `/chat` turn. */
  pinEvent(event: PinnedChatEvent): void {
    this.pinnedEvent = event;
  }

  /** Clear the pinned event context. */
  clearPinnedEvent(): void {
    this.pinnedEvent = null;
  }

  saveConversationScrollPosition(id: string, scrollTop: number): void {
    this.#conversationScrollPositions.set(id, Math.max(0, scrollTop));
  }

  getConversationScrollPosition(id: string): number | null {
    return this.#conversationScrollPositions.get(id) ?? null;
  }

  // ==========================================================================
  // Conversation persistence (absorbed from the legacy `useConversations`).
  // Guest vs authenticated branching matches the legacy hooks exactly.
  // ==========================================================================

  private get isAuthenticated(): boolean {
    return !!getAuthState().user;
  }

  /**
   * List conversations for the current user. Guests return an empty list.
   */
  async listConversations(options?: {
    limit?: number;
    offset?: number;
  }): Promise<{ conversations: ConversationListItem[]; total: number }> {
    if (!this.isAuthenticated) return { conversations: [], total: 0 };
    return conversationsRemote.listConversations(options ?? {});
  }

  /** Search conversations by content (authenticated only). */
  async searchConversations(query: string): Promise<ConversationListItem[]> {
    if (!query.trim()) return [];
    if (!this.isAuthenticated) return [];
    return conversationsRemote.searchConversations({ query });
  }

  /** Get a single conversation with all its messages (authenticated only). */
  async getConversation(
    id: string | null
  ): Promise<ConversationWithMessages | null> {
    if (!id || !this.isAuthenticated) return null;
    const result = await conversationsRemote.getConversation({ id });
    return result as ConversationWithMessages | null;
  }

  /**
   * Read a guest conversation (with messages) from IndexedDB.
   * Fails safe: a read error (private mode, storage disabled) returns null
   * instead of throwing, so the chat UI never blocks on a persistence layer
   * the conversation can still run without.
   */
  async getGuestConversation(
    id: string | null
  ): Promise<GuestConversationWithMessages | null> {
    if (!id) return null;
    try {
      return await getGuestConversationWithMessages(id);
    } catch (readError) {
      console.error(
        "[chat] Failed to read guest conversation from IndexedDB:",
        readError
      );
      return null;
    }
  }

  /** Create a new (authenticated) conversation. */
  async createConversation(id?: string): Promise<{ id: string }> {
    if (!this.isAuthenticated) throw new Error("Not authenticated");
    const conversation = await conversationsRemote.createConversation(
      id ? { id } : {}
    );
    this.#bumpConversations();
    return conversation;
  }

  /** Rename a conversation. */
  async updateConversation(data: { id: string; title: string }): Promise<void> {
    if (!this.isAuthenticated) throw new Error("Not authenticated");
    await conversationsRemote.updateConversation({
      id: data.id,
      updates: { title: data.title },
    });
    this.#bumpConversations();
  }

  /** Delete a conversation. */
  async deleteConversation(id: string): Promise<void> {
    if (!this.isAuthenticated) throw new Error("Not authenticated");
    await conversationsRemote.deleteConversation({ id });
    this.#bumpConversations();
  }

  /** Add a message to a conversation (authenticated only). */
  async addMessage(data: AddMessageInput): Promise<Message> {
    if (!this.isAuthenticated) throw new Error("Not authenticated");
    const saved = await messagesRemote.addMessage(data);
    this.#bumpConversations();
    return saved;
  }

  /** Update a message's attached data (authenticated only). */
  async updateMessageAttachedData(data: {
    messageId: string;
    attachedData: MessageAttachedData;
  }): Promise<void> {
    if (!this.isAuthenticated) throw new Error("Not authenticated");
    await messagesRemote.updateMessageAttachedData(data);
  }

  /**
   * Generate a conversation title from the first message. Guests fall back to
   * the local title (their conversations are ephemeral, so no server write).
   */
  async generateTitle(data: {
    conversationId: string;
    firstMessage: string;
  }): Promise<{ title: string }> {
    if (!this.isAuthenticated) {
      return { title: getFallbackConversationTitle(data.firstMessage) };
    }
    const result = await generateTitleRemote.generateAndSaveTitle(data);
    this.#bumpConversations();
    return result;
  }

  #bumpConversations(): void {
    this.conversationsVersion++;
  }
}

/** Module singleton — survives navigation, like the legacy ChatProvider. */
export const chatState = new ChatState();

export function getChatState(): ChatState {
  return chatState;
}
