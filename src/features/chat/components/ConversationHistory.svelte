<script lang="ts">
	import { page } from '$app/state'
	import { useMachine } from '@xstate/svelte'
	import { createConversationHistoryMachine } from '../lib/conversation-history.machine.ts'
	import { MessageCircle } from 'lucide-svelte'
	import * as m from '#paraglide/messages.js'
	import { useAuthContext } from '#features/auth/hooks/auth-context.svelte.ts'
	import { chatState } from '#features/chat/state/chat.svelte.ts'

	let { collapsed = false }: { collapsed?: boolean } = $props()

	const auth = useAuthContext()
	const conversationId = $derived((page.params.conversationId as string | undefined) ?? null)

	const { snapshot, send } = useMachine(
		createConversationHistoryMachine(() => chatState.listConversations({ limit: 12 }))
	)
	const conversations = $derived(
		$snapshot.context.userId === auth.user?.id ? $snapshot.context.conversations : []
	)
	$effect(() => {
		send({ type: 'SYNC', userId: auth.user?.id ?? null, version: chatState.conversationsVersion })
	})
</script>

{#if auth.user && (conversations.length > 0 || $snapshot.matches('loading') || $snapshot.matches('failed'))}
	<section class="flex flex-col gap-1.5 border-t border-[#3b3b42] pt-5" aria-busy={$snapshot.matches('loading')}>
		{#if !collapsed}
			<p class="text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase">
				{m.chat_history()}
			</p>
		{/if}
		{#if $snapshot.matches('failed')}
			<button
				type="button"
				class="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-[#ccccd4] hover:text-[#d0ff36]"
				onclick={() => send({ type: 'RETRY' })}
				title={m.chat_history_error()}
			>
				{#if !collapsed}{m.chat_history_error()} — {/if}{m.chat_retry()}
			</button>
		{:else if $snapshot.matches('loading') && conversations.length === 0 && !collapsed}
			<p class="py-2 text-xs text-[#8f8f9b]" role="status">{m.chat_history_loading()}</p>
		{/if}

		<div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
			{#each conversations.slice(0, 6) as conversation (conversation.id)}
				{@const active = conversation.id === conversationId}
				<a
					href="/chat/{conversation.id}"
					title={conversation.title || undefined}
					class={[
						'group flex min-h-11 items-center gap-2.5 rounded-xl border px-3.5 py-2 text-sm transition-colors',
						active
							? 'border-[#d0ff36]/60 bg-[#29320c] text-[#d0ff36]'
							: 'border-[#2b2b32] bg-[#19191d] text-[#d5d5db] hover:border-[#d0ff36]/60 hover:text-white'
					]}
				>
					<MessageCircle class="size-4 shrink-0 text-[#8f8f9b] group-hover:text-[#d0ff36]" aria-hidden="true" />
					{#if !collapsed}
						<span class="truncate font-medium">
							{conversation.title || m.chat_untitled()}
						</span>
					{/if}
				</a>
			{/each}
		</div>
	</section>
{/if}
