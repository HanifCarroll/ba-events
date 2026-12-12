<script lang="ts">
	import { untrack } from 'svelte'
	import { Mic, Send, Square } from 'lucide-svelte'
	import * as m from '#paraglide/messages.js'
	import { toast } from 'svelte-sonner'
	import { getLocale } from '#paraglide/runtime.js'
	import { useSpeech } from '#features/chat/lib/speech.svelte.ts'

	let {
		onSend,
		onStop,
		canStop = false,
		disabled = false,
		emphasized = false,
		initialValue = '',
		placeholder = undefined
	}: {
		onSend: (message: string) => void
		onStop?: (() => void) | undefined
		canStop?: boolean | undefined
		disabled?: boolean | undefined
		emphasized?: boolean | undefined
		initialValue?: string | undefined
		placeholder?: string | undefined
	} = $props()

	let value = $state(untrack(() => initialValue))
	let isFocused = $state(false)

	let textareaRef = $state<HTMLTextAreaElement | null>(null)

	// Speech-to-text via the browser Web Speech API. Resolved after mount so SSR
	// and client renders agree (avoids hydration mismatch); `mode` is a browser
	// capability and never changes for the lifetime of the component.
	const speech = useSpeech({
		getLanguage: () => (getLocale() === 'es' ? 'es-AR' : 'en-US'),
		getText: () => value,
		onTranscript: (text) => {
			value = text
		},
		onFailure: (failure) => {
			if (failure === 'permission') toast.error(m.chat_dictate_permission())
			else if (failure === 'language-pack') toast.error(m.chat_dictate_install_error())
		},
		isDisabled: () => disabled
	})
	const speechState = speech.snapshot
	const isSupported = $derived(!$speechState.matches('uninitialized') && !$speechState.matches('unsupported'))
	const isListening = $derived($speechState.matches('recognizing') || $speechState.matches('preparing'))
	const handleMicClick = speech.toggle

	function handleSubmit() {
		if (value.trim() && !disabled) {
			speech.cancel()
			onSend(value.trim())
			value = ''
		}
	}

	function handleKeyDown(e: KeyboardEvent) {
		// Enter to send, Shift+Enter for newline
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault()
			handleSubmit()
		}
	}

	const canSubmit = $derived(value.trim().length > 0 && !disabled)

	// `autocorrect` is a non-standard (but widely supported on mobile) textarea
	// attribute that Svelte's HTML element types do not include.
	const autocorrectAttrs: Record<string, string> = { autocorrect: 'on' }

	// Refocus on desktop/fine-pointer devices only so mobile keyboards don't
	// pop back up and cover event cards right after a reply arrives.
	$effect(() => {
		if (!disabled && textareaRef && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
			textareaRef.focus()
		}
	})
</script>

<div class="relative">
	<!-- No <form> wrapper - prevents Chrome autofill bar on mobile -->
	<div class="relative px-4 pb-4 pt-2 sm:px-8 sm:pb-5 bg-background">
		<div class="max-w-[860px] mx-auto">
			{#if emphasized}
				<p class="mb-1.5 px-1 text-sm font-medium text-foreground">{m.home_composer_label()}</p>
			{/if}
			<div
				class="relative flex items-end gap-2 rounded-2xl bg-field p-1.5 text-field-foreground outline-offset-3 {isFocused
					? 'outline-2 outline-ring'
					: ''} {disabled ? 'opacity-60' : ''}"
			>
				<!-- Auto-growing textarea wrapper using CSS grid trick -->
				<div
					class="flex-1 grid min-h-[46px] after:content-[attr(data-replicated-value)_'_'] after:whitespace-pre-wrap after:invisible after:col-start-1 after:col-end-2 after:row-start-1 after:row-end-2 after:py-3 after:px-4 after:text-base after:sm:text-sm after:leading-normal after:font-[inherit] after:border after:border-transparent"
					data-replicated-value={value}
				>
					<textarea
						bind:this={textareaRef}
						bind:value={value}
						{...autocorrectAttrs}
						onkeydown={handleKeyDown}
						onfocus={() => (isFocused = true)}
						onblur={() => (isFocused = false)}
						placeholder={placeholder ?? m.chat_placeholder()}
						{disabled}
						rows={1}
						autocomplete="off"
						autocapitalize="sentences"
						spellcheck
						data-form-type="other"
						data-lpignore="true"
						data-1p-ignore="true"
						aria-autocomplete="none"
						aria-label={m.chat_input_label()}
						class="col-start-1 col-end-2 row-start-1 row-end-2 resize-none overflow-y-auto max-h-40 min-h-[46px] bg-transparent px-4 py-3 text-base sm:text-sm text-field-foreground leading-normal placeholder:text-field-muted-foreground focus:outline-none disabled:cursor-not-allowed"
					></textarea>
				</div>

				<button
					type="button"
					onclick={handleMicClick}
					disabled={disabled || !isSupported}
					aria-label={isListening ? m.chat_stop_dictating() : m.chat_dictate()}
					aria-pressed={isListening}
					title={!isSupported ? m.chat_dictate_unsupported() : undefined}
					class="size-11 rounded-xl shrink-0 transition-colors duration-200 flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-foreground {!isSupported
						? 'text-field-muted-foreground/40 cursor-not-allowed'
						: 'text-field-muted-foreground hover:text-field-foreground hover:bg-field-foreground/10'} {isListening
						? 'text-red-700 bg-red-500/15 hover:bg-red-500/25 animate-pulse'
						: ''}"
				>
					<Mic class="h-4 w-4" />
					<span class="sr-only">
						{isListening ? m.chat_stop_dictating() : m.chat_dictate()}
					</span>
				</button>

				{#if canStop && onStop}
					<button
						type="button"
						onclick={onStop}
						aria-label={m.chat_stop_response()}
						class="size-11 rounded-xl shrink-0 flex items-center justify-center border border-primary-foreground bg-primary text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-foreground"
					>
						<Square class="h-4 w-4" aria-hidden="true" />
					</button>
				{:else}
					<button
						type="button"
						onclick={handleSubmit}
						disabled={!canSubmit}
						class="size-11 rounded-xl shrink-0 flex items-center justify-center border border-primary-foreground bg-primary text-primary-foreground transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-foreground {canSubmit
							? 'hover:bg-primary-hover'
							: 'cursor-not-allowed opacity-60'}"
					>
						<Send class="h-4 w-4" />
						<span class="sr-only">{m.chat_send()}</span>
					</button>
				{/if}
			</div>
		</div>
	</div>
</div>
