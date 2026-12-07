<script lang="ts">
	import { MapPin, Navigation, ExternalLink } from 'lucide-svelte'
	import { openMapsUrl } from '#shared/lib/utils/maps.ts'
	import type { DirectionsData } from '#shared/lib/types.ts'
	import * as m from '#paraglide/messages.js'

	let { directions }: { directions: DirectionsData } = $props()

	function handleClick(event: MouseEvent) {
		event.preventDefault()
		openMapsUrl(directions.mapsUrl)
	}
</script>

<div class="rounded-2xl border border-[#3b3b42] bg-[#19191d] p-4 sm:p-5">
	<div class="flex items-start gap-3">
		<div class="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#d0ff36]/30 bg-[#29320c] text-[#d0ff36]">
			<Navigation class="size-4" aria-hidden="true" />
		</div>

		<div class="min-w-0 flex-1">
			{#if directions.eventName}
				<p class="mb-0.5 truncate text-xs font-medium text-[#d0ff36]">{m.chat_directions_title()}</p>
			{/if}

			<h4 class="font-display text-lg leading-tight font-semibold text-[#f6f6f7] sm:text-xl">
				{directions.venueName}
			</h4>

			<div class="mt-1.5 flex items-start gap-2 text-sm text-[#ccccd4]">
				<MapPin class="mt-0.5 size-4 shrink-0 text-[#8f8f9b]" aria-hidden="true" />
				<span class="leading-relaxed">{directions.address}</span>
			</div>

			{#if directions.origin}
				<p class="mt-1.5 text-xs font-medium text-[#b5b5c0]">
					{m.chat_directions_from({ origin: directions.origin })}
				</p>
			{/if}
		</div>
	</div>

	<a
		href={directions.mapsUrl}
		onclick={handleClick}
		class="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-[#171a0c] bg-[#d0ff36] px-5 text-sm font-semibold text-[#171a0c] transition-colors hover:bg-[#bde62f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-auto"
	>
		<Navigation class="size-4 shrink-0" aria-hidden="true" />
		<span>{directions.origin ? m.chat_open_transit_maps() : m.chat_open_google_maps()}</span>
		<ExternalLink class="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
	</a>
</div>
