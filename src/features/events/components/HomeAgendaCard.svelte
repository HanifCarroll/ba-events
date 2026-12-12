<script lang="ts">
	import { ArrowUpRight, MessageCircle } from 'lucide-svelte'
	import { on } from 'svelte/events'
	import { trackAgendaCardClick, type AgendaCardSurface } from '#shared/lib/analytics.ts'
	import * as m from '#paraglide/messages.js'
	import { formatDoorsTime, formatShortDate, formatTime } from '#shared/lib/utils/formatting.ts'
	import { formatEventKind } from '../lib/event-summary.ts'
	import { formatPrice } from '../lib/format-price.ts'
	import { homeDay, type HomeAgendaCardEvent, type HomeAgendaEvent } from '../lib/home-feed.ts'
	import { barrioPaths } from '#features/discovery/lib/place-pages.ts'
	import { HOME_ARTWORK_SIZES } from '../lib/artwork-delivery.ts'
	import EventArtwork from './EventArtwork.svelte'

	let { event, index, displayDay, surface, onAsk }: {
		event: HomeAgendaCardEvent
		index: number
		displayDay: string
		surface: AgendaCardSurface
		onAsk?: ((event: HomeAgendaEvent) => void) | undefined
	} = $props()
	let expanded = $state<string | null>(null)
	let hovered = $state<string | null>(null)
	const visibleTooltip = $derived(hovered ?? expanded)

	function dismissTooltip(event: KeyboardEvent) {
		if (event.key !== 'Escape') return
		expanded = null
		hovered = null
	}

	$effect(() => {
		if (visibleTooltip) return on(window, 'keydown', dismissTooltip)
	})

	const sourceIsPost = $derived(/^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/[\w-]+\/?(?:[?#].*)?$/i.test(event.sourceUrl ?? ''))
	const hasTime = $derived(event.time_tba || !event.is_all_day)
	const ongoingFromEarlierDay = $derived(homeDay(event.starts_at) < displayDay)
	const kindLabel = $derived(event.event_kind ? formatEventKind(event.event_kind) : null)
	const price = $derived(event.payWhatYouCan ? m.home_price_pay_what_you_can() : formatPrice(event.price, event.is_free, event.priceAdvance))
	const barrioLink = $derived(!event.location_hidden && !event.location_tba && event.venue_neighborhood
		? barrioPaths.get(event.venue_neighborhood) : undefined)
	const venue = $derived(event.location_hidden ? m.event_location_hidden() :
		[event.venue_name, event.venue_neighborhood].filter(Boolean).join(' · ') || m.concierge_location_tba())
	const terms = [
		{ term: 'a la gorra', explain: m.home_glossary_gorra },
		{ term: 'peña', explain: m.home_glossary_pena },
		{ term: 'variet[eé]', explain: m.home_glossary_variete },
		{ term: 'jam', explain: m.home_glossary_jam },
		{ term: 'micr[oó]fono abierto|open[ -]mic', explain: m.home_glossary_mic },
	].map(({ term, explain }) => ({ pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:${term})(?![\\p{L}\\p{N}])`, 'giu'), explain }))

	function glossaryParts(text: string) {
		const line = text.normalize()
		const matches = terms.flatMap(({ pattern, explain }) =>
			Array.from(line.matchAll(pattern), (match) => ({ index: match.index, word: match[0], explain }))
		).sort((a, b) => a.index - b.index)
		let end = 0
		const parts = matches.map((match) => {
			const before = line.slice(end, match.index)
			end = match.index + match.word.length
			return { ...match, before }
		})
		return { parts, rest: line.slice(end) }
	}
</script>

{#snippet glossaryText(text: string, field: 'title' | 'meta' | 'price')}
	{@const { parts, rest } = glossaryParts(text)}
	{#each parts as { before, word, index, explain } (index)}
		{@const id = `gloss-${event.id}-${field}-${index}`}
		{before}<span
			role="group"
			onpointerenter={(event) => { if (event.pointerType === 'mouse') hovered = id }}
			onpointerleave={() => { if (hovered === id) hovered = null }}
		><button
			type="button"
			class={['relative z-10 inline cursor-help text-left decoration-dotted underline-offset-4', field === 'title' ? 'hover:underline focus-visible:underline' : 'underline']}
			aria-expanded={visibleTooltip === id}
			aria-controls={id}
			aria-describedby={id}
			onclick={() => { expanded = expanded === id ? null : id }}
		>{word}</button><span {id} role="tooltip" hidden={visibleTooltip !== id} class="absolute inset-x-0 top-full z-20 border-l-2 border-[#d0ff36] bg-[#28282f] px-3 py-2 text-sm font-normal text-[#eeeeef]">{explain()}</span></span>
	{/each}{rest}
{/snippet}

{#snippet startDate()}
	<time datetime={event.starts_at}>{formatShortDate(event.starts_at)}</time>{#if hasTime}{' · '}{/if}
{/snippet}

<article data-section="event-card" class="agenda-card flex min-w-0 flex-col border-b border-[#3b3b42] pb-3">
	<div class="card-content group relative">
		<a href={`/events/${encodeURIComponent(event.id)}`} onclick={() => trackAgendaCardClick(event.id, surface, 'event_detail')} class="card-art block after:absolute after:inset-0 after:z-1">
			<EventArtwork
				eventId={event.id}
				imageUrl={event.image_url}
				imageWidth={event.image_width}
				imageHeight={event.image_height}
				sizes={HOME_ARTWORK_SIZES}
				aspectRatio="4 / 5"
				blurFill
				alt={event.name}
				loading={index < 4 ? 'eager' : 'lazy'}
				fetchpriority={index === 0 ? 'high' : 'auto'}
				class="w-full rounded-none! bg-[#1d1d23]!"
			/>
		</a>
		<div class="card-copy space-y-1 pt-2 wrap-anywhere">
			<div class={['flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums sm:text-sm', !kindLabel && !hasTime && !ongoingFromEarlierDay && 'hidden md:flex']}>
				{#if kindLabel}
					<span data-event-kind={event.event_kind} class="inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]">{kindLabel}</span>
				{/if}
				<div class={['text-[#d0ff36]', !hasTime && !ongoingFromEarlierDay && 'hidden md:inline']}>
					{#if ongoingFromEarlierDay}
						<span>{m.home_ongoing()}</span>{' · '}{@render startDate()}
					{:else}
						<span class="hidden md:inline">{@render startDate()}</span>
					{/if}
					{#if event.slotStarts}
						{#each event.slotStarts as slot, i (slot)}{#if i}{' · '}{/if}<time datetime={slot}>{formatTime(slot)}</time>{/each}
					{:else if event.time_tba}
						{#if event.doors_at}<time datetime={event.doors_at}>{formatDoorsTime(event.doors_at, event.starts_at)}</time>{:else}{m.concierge_time_tba()}{/if}
					{:else if hasTime}<time datetime={event.starts_at}>{formatTime(event.starts_at)}</time>{/if}
				</div>
			</div>
			<div class="relative">
				<h2 class="line-clamp-2 text-base leading-tight font-semibold has-[:focus-visible]:line-clamp-none has-[[aria-expanded=true]]:line-clamp-none group-has-[a:hover]:underline group-has-[a:focus-visible]:underline">{@render glossaryText(event.name, 'title')}</h2>
			</div>
			<p class="relative text-xs leading-snug text-[#ccccd4]">
				{#if barrioLink}
					{#if event.venue_name}{@render glossaryText(event.venue_name, 'meta')}{' · '}{/if}<a data-sveltekit-reload class="relative z-10 underline-offset-4 hover:underline focus-visible:underline" href={barrioLink}>{event.venue_neighborhood}</a>
				{:else}{@render glossaryText(venue, 'meta')}{/if}<span class="hidden md:inline">{' · '}</span><span class="block text-[#f6f6f7] md:inline md:text-inherit">{@render glossaryText(price, 'price')}</span>
			</p>
		</div>
	</div>
	<div class="card-actions mt-auto flex flex-wrap items-center gap-x-2 pt-1 text-xs max-[360px]:gap-x-1 md:gap-x-2.5">
		{#if event.sourceUrl}
			<a
				href={event.sourceUrl}
				target="_blank"
				rel="noopener noreferrer"
				onclick={() => trackAgendaCardClick(event.id, surface, 'source')}
				aria-label={sourceIsPost ? m.home_view_post_for_event({ name: event.name }) : m.home_view_event_named({ name: event.name })}
				class="action-link inline-flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-[#ccccd4] underline-offset-4 hover:text-white hover:underline focus-visible:underline"
			>
				<span class="action-pill action-pill-source inline-flex items-center gap-1">
					<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" /> <span>{sourceIsPost ? m.home_view_post() : m.home_view_event()}</span>
				</span>
			</a>
		{/if}
		{#if onAsk}
			<button
				type="button"
				aria-label={m.home_ask_event({ name: event.name })}
				onclick={() => onAsk?.(event)}
				class="action-ask inline-flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-[#d0ff36] underline-offset-4 hover:underline focus-visible:underline"
			>
				<span class="action-pill action-pill-ask inline-flex items-center gap-1">
					<MessageCircle class="size-3.5 shrink-0" aria-hidden="true" /> <span>{m.home_ask()}</span>
				</span>
			</button>
		{/if}
	</div>
</article>

<style>
	@media (width < 48rem) {
		.agenda-card {
			position: relative;
			display: grid;
			grid-template-columns: 96px minmax(0, 1fr);
			grid-template-rows: auto 1fr;
			column-gap: 0.75rem;
		}

		.card-content { display: contents; }
		.card-art { grid-row: span 2; }
		.card-copy { padding-top: 0; }
		.card-actions {
			position: relative;
			z-index: 2;
			align-self: start;
			justify-self: start;
			margin: 0 0 -0.5rem;
			padding-top: 0;
		}
		.action-pill {
			height: 1.75rem;
			padding-inline: 0.6875rem;
			border-radius: 9999px;
			font-weight: 500;
			line-height: 1;
			gap: 0.3125rem;
			transition: background-color 150ms ease, border-color 150ms ease;
		}
		.action-pill-source {
			background: #1d1d23;
			border: 1px solid #2d2d35;
		}
		.action-link:is(:hover, :focus-visible) .action-pill-source {
			background: #28282f;
			border-color: #3b3b42;
		}
		.action-pill-ask {
			background: #29320c;
			border: 1px solid rgb(208 255 54 / 0.22);
		}
		.action-ask:is(:hover, :focus-visible) .action-pill-ask {
			background: #364210;
			border-color: rgb(208 255 54 / 0.45);
		}
	}

	@media (width <= 360px) {
		.action-pill {
			padding-inline: 0.4375rem;
			gap: 0.25rem;
		}
	}

	@media (width < 360px) {
		.action-pill {
			padding-inline: 0.375rem;
			gap: 0.1875rem;
			font-size: 0.6875rem;
		}
	}
</style>
