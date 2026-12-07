<script lang="ts">
	import { onMount } from 'svelte'
	import { ThumbsUp, ThumbsDown } from 'lucide-svelte'
	import * as m from '#paraglide/messages.js'
	import { track } from '#shared/lib/analytics.ts'
	import { createResponseFeedback, type ResponseFeedbackContext, type Helpfulness } from '../lib/response-feedback.ts'

	let { context }: { context: ResponseFeedbackContext } = $props()
	let group: HTMLDivElement
	let rating = $state<Helpfulness | null>(null)
	let feedback: ReturnType<typeof createResponseFeedback> | undefined

	onMount(() => {
		let storage: Storage | undefined
		try { storage = window.sessionStorage } catch { /* Browser storage can be disabled. */ }
		feedback = createResponseFeedback(context, storage, track)
		rating = feedback.state.rating
		// Count offers actually brought into view, rather than every historical reply.
		const observer = new IntersectionObserver(entries => {
			if (entries.some(entry => entry.isIntersecting)) {
				feedback?.show()
				observer.disconnect()
			}
		})
		observer.observe(group)
		return () => observer.disconnect()
	})

	function rate(value: Helpfulness) {
		feedback?.rate(value)
		rating = feedback?.state.rating ?? value
	}
</script>

<div
	bind:this={group}
	role="group"
	aria-label={m.chat_helpfulness_question()}
	class="flex items-center gap-1 text-xs text-[#8f8f9b]"
>
	<button
		type="button"
		aria-label={m.chat_helpfulness_yes()}
		aria-pressed={rating === 'helpful'}
		onclick={() => rate('helpful')}
		class="inline-flex size-8 items-center justify-center rounded-full border border-transparent text-[#8f8f9b] transition-colors hover:border-[#3b3b42] hover:bg-[#19191d] hover:text-[#f6f6f7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-[#d0ff36]/50 aria-pressed:bg-[#29320c] aria-pressed:text-[#d0ff36]"
	>
		<ThumbsUp class="size-3.5" aria-hidden="true" />
	</button>
	<button
		type="button"
		aria-label={m.chat_helpfulness_no()}
		aria-pressed={rating === 'not_helpful'}
		onclick={() => rate('not_helpful')}
		class="inline-flex size-8 items-center justify-center rounded-full border border-transparent text-[#8f8f9b] transition-colors hover:border-[#3b3b42] hover:bg-[#19191d] hover:text-[#f6f6f7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-[#d0ff36]/50 aria-pressed:bg-[#29320c] aria-pressed:text-[#d0ff36]"
	>
		<ThumbsDown class="size-3.5" aria-hidden="true" />
	</button>
	<span role="status" class="pl-1 text-[11px] text-[#ccccd4]">
		{rating ? m.chat_helpfulness_thanks() : ''}
	</span>
</div>
