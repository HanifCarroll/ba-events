<script lang="ts">
	import { MapPin, Globe, AtSign, Calendar } from 'lucide-svelte'
	import type { VenueDetailsData } from '#shared/lib/types.ts'
	import * as m from '#paraglide/messages.js'

	let { venue }: { venue: VenueDetailsData } = $props()

	// External hrefs are untrusted data: only http/https protocols pass through.
	function safeHref(value: string | null | undefined): string | null {
		if (!value) return null
		const trimmed = value.trim()
		return /^https?:\/\//i.test(trimmed) ? trimmed : null
	}

	const venueListingsHref = $derived(
		venue.venuePath && venue.venuePath.startsWith('/lugares/') ? venue.venuePath : null
	)
	const websiteHref = $derived(safeHref(venue.website))
	const instagramHref = $derived(
		safeHref(venue.instagram) ??
			(venue.instagram
				? `https://instagram.com/${(venue.instagram as string).replace(/^@/, '').trim()}`
				: null)
	)
</script>

<div class="rounded-2xl border border-[#3b3b42] bg-[#19191d] p-4 sm:p-5">
	<div class="flex items-start gap-3">
		<div class="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#d0ff36]/30 bg-[#29320c] text-[#d0ff36]">
			<MapPin class="size-4" aria-hidden="true" />
		</div>
		<div class="min-w-0 flex-1">
			<h4 class="font-display text-lg leading-tight font-semibold text-[#f6f6f7] sm:text-xl">
				{venue.venueName}
			</h4>
			{#if venue.neighborhood || venue.address}
				<p class="mt-1 text-sm leading-relaxed text-[#ccccd4]">
					{[venue.address, venue.neighborhood].filter(Boolean).join(' · ')}
				</p>
			{/if}
		</div>
	</div>

	{#if venueListingsHref || websiteHref || instagramHref}
		<div class="mt-4 flex flex-wrap gap-2">
			{#if venueListingsHref}
				<a
					href={venueListingsHref}
					data-sveltekit-reload
					class="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#d0ff36]/50 bg-[#29320c]/60 px-4 text-xs font-medium text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#29320c]"
				>
					<Calendar class="size-3.5 shrink-0" aria-hidden="true" />
					<span>{m.chat_venue_listings()}</span>
				</a>
			{/if}
			{#if websiteHref}
				<a
					href={websiteHref}
					target="_blank"
					rel="noopener noreferrer"
					class="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-4 text-xs font-medium text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
				>
					<Globe class="size-3.5 shrink-0" aria-hidden="true" />
					<span>{m.chat_venue_website()}</span>
				</a>
			{/if}
			{#if instagramHref}
				<a
					href={instagramHref}
					target="_blank"
					rel="noopener noreferrer"
					class="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-transparent px-4 text-xs font-medium text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
				>
					<AtSign class="size-3.5 shrink-0" aria-hidden="true" />
					<span>{m.nav_instagram()}</span>
				</a>
			{/if}
		</div>
	{/if}
</div>
