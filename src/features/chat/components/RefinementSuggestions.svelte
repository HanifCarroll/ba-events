<script lang="ts">
	import { Moon, Calendar, Ticket, MapPin, Sparkles, List } from 'lucide-svelte'
	import type { IconProps } from 'lucide-svelte'
	import type { SvelteComponentTyped } from 'svelte'
	import { cn } from '#shared/lib/utils/index.ts'
	import type { RefinementSuggestion } from '#shared/lib/types.ts'

	// lucide-svelte v1 ships Svelte 4-style class components, so the map is
	// typed as the component constructor rather than Svelte 5's `Component`.
	type IconComponent = typeof SvelteComponentTyped<IconProps>

	const iconMap: Record<string, IconComponent> = {
		moon: Moon,
		calendar: Calendar,
		ticket: Ticket,
		'map-pin': MapPin,
		sparkles: Sparkles,
		list: List
	}

	let {
		suggestions,
		onSelect,
		disabled = false
	}: {
		suggestions: RefinementSuggestion[]
		onSelect: (prompt: string) => void
		disabled?: boolean
	} = $props()
</script>

{#if suggestions.length > 0}
	<div class="mt-4 flex flex-wrap gap-2 animate-fade-in-up">
		{#each suggestions as suggestion (suggestion.id)}
			{@const Icon = suggestion.icon ? iconMap[suggestion.icon] : null}
			{@const isAlternatives = suggestion.id === 'show-alternatives'}
			<button
				type="button"
				onclick={() => onSelect(suggestion.prompt)}
				{disabled}
				class={cn(
					'inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors',
					isAlternatives
						? 'border-[#d0ff36]/55 bg-[#29320c]/70 text-[#d0ff36] hover:border-[#d0ff36] hover:bg-[#29320c]'
						: 'border-[#3b3b42] bg-[#19191d] text-[#e4e4e9] hover:border-[#d0ff36] hover:bg-[#29320c]/60 hover:text-[#d0ff36]',
					'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
					'disabled:cursor-not-allowed disabled:opacity-50'
				)}
			>
				{#if Icon}
					<Icon class="size-3.5 shrink-0" aria-hidden="true" />
				{/if}
				<span>{suggestion.label}</span>
			</button>
		{/each}
	</div>
{/if}
