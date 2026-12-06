<script lang="ts">
	import {
		Calendar,
		MapPin,
		Clock,
		ExternalLink,
		Ticket,
		Info,
		Share2,
		Check
	} from 'lucide-svelte';
	import SaveEventButton from './SaveEventButton.svelte';
	import EventArtwork from './EventArtwork.svelte';
	import { Button } from '#shared/ui/button/index.ts';
	import { formatPrice } from '../lib/format-price.ts';
	import { formatCategoryLabel, formatEventKind } from '../lib/event-summary.ts';
	import { formatEventCardTime, formatShortDate } from '#shared/lib/utils/formatting.ts';
	import { track } from '#shared/lib/analytics.ts';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getEventUrl } from '#shared/lib/utils/url.ts';
	import { getLocale } from '#paraglide/runtime.js';
	import { pickDescriptionSummary } from '#features/events/lib/description-presentation.ts';
	import { buildEventDetailData } from '#features/events/lib/event-detail-data.ts';
	import {
		getChatEventHref,
		getEventDetailsGotoOptions,
		shouldInterceptChatEventClick
	} from '#features/events/lib/event-detail-navigation.ts';
	import {
		getExternalActionKind,
		getExternalActionLabel,
		getExternalEventUrl,
		getExternalLinkType,
		getSourceLabel
	} from '#features/events/lib/source-presentation.ts';
	import type { EventWithVenue } from '#shared/lib/types.ts';
	import * as m from '#paraglide/messages.js';

	let {
		event,
		responseId,
		position,
		source = 'chat',
		variant = 'default',
		commentary,
		tips
	}: {
		event: EventWithVenue;
		responseId?: string;
		/** Position in the list (0-indexed) for analytics */
		position?: number;
		/** Source context for analytics */
		source?: 'chat' | 'saved_page';
		/** Card variant - hero is larger, always expanded, for single recommendations */
		variant?: 'default' | 'hero';
		/** Claude's personalized commentary about why this event fits (hero variant) */
		commentary?: string;
		/** Practical tips like "get there around 10pm" (hero variant) */
		tips?: string[];
	} = $props();

	const locale = getLocale() as 'en' | 'es';
	const dateStr = $derived(formatShortDate(event.starts_at));
	const timeStr = $derived(formatEventCardTime(event, locale));
	const priceDisplay = $derived(formatPrice(event.price, event.is_free));
	const isFree = $derived(event.is_free || event.price === 0);
	const summaryDescription = $derived(pickDescriptionSummary(event, locale));
	const hasDescription = $derived(Boolean(summaryDescription));
	const sourceLabel = $derived(getSourceLabel(event.source));
	const placeLabel = $derived(
		event.location_hidden
			? m.event_location_hidden()
			: event.venue_name || event.venue_neighborhood || m.concierge_location_tba()
	);

	const externalUrl = $derived(getExternalEventUrl(event));
	const externalActionKind = $derived(getExternalActionKind(event.source));
	const externalActionLabel = $derived(getExternalActionLabel(externalActionKind, sourceLabel));
	const eventKindLabel = $derived(event.event_kind ? formatEventKind(event.event_kind, locale) : null);
	const contextSegments = $derived([
		...(sourceLabel ? [sourceLabel] : []),
		...(eventKindLabel ? [eventKindLabel] : event.categories.slice(0, 2).map((category) => formatCategoryLabel(category, locale))),
		...(!hasDescription ? [m.event_limited_info()] : [])
	]);

	const standaloneDetailsHref = $derived(`/events/${event.id}`);
	const chatPathname = $derived(page.url.pathname);
	const detailsHref = $derived(
		source === 'chat' ? getChatEventHref(chatPathname, event.id) : standaloneDetailsHref
	);

	let copied = $state(false);

	const handleShare = async () => {
		const shareUrl = getEventUrl(event.id);
		const shareText = event.venue_name
			? m.event_share_text_venue({ name: event.name, venue: event.venue_name })
			: m.event_share_text_no_venue({ name: event.name });

		if (navigator.share) {
			try {
				await navigator.share({ title: event.name, text: shareText, url: shareUrl });
				return;
			} catch {
				// User canceled or share failed — fall back to clipboard
			}
		}

		await navigator.clipboard.writeText(shareUrl);
		copied = true;
		setTimeout(() => {
			copied = false;
		}, 2000);
	};

	const handleExternalClick = () => {
		track('event:link_clicked', {
			...(responseId ? { response_id: responseId } : {}),
			event_id: event.id,
			link_type: getExternalLinkType(externalActionKind)
		});
	};

	const handleDetailsClick = async (click: MouseEvent) => {
		track('chat:event_clicked', {
			...(responseId ? { response_id: responseId } : {}),
			event_id: event.id,
			position,
			source
		});

		// Keep the live chat mounted for ordinary in-app chat clicks. Modified
		// clicks and saved/direct links retain normal browser/SSR navigation.
		if (!shouldInterceptChatEventClick(source, click)) return;

		click.preventDefault();
		await goto(
			detailsHref,
			getEventDetailsGotoOptions(buildEventDetailData(event), page.state, responseId)
		);
	};
</script>

{#snippet thumbnail()}
	<!-- Decorative: the title and the Details link already name and open the event. -->
	<div class="chat-card-art" aria-hidden="true">
		{#if event.image_url}
			<EventArtwork
				eventId={event.id}
				imageUrl={event.image_url}
				imageWidth={event.image_width}
				imageHeight={event.image_height}
				sizes="96px"
				aspectRatio="4 / 5"
				blurFill
				class="w-full rounded-none! bg-muted!"
			/>
		{:else}
			<div class="grid aspect-[4/5] w-full place-items-center bg-muted text-muted-foreground">
				<Calendar class="size-6" />
			</div>
		{/if}
	</div>
{/snippet}

{#if variant === 'hero'}
	<!-- ============================================================================= -->
	<!-- HERO VARIANT - The confident single recommendation -->
	<!-- ============================================================================= -->
	<div class="mt-6 pb-7">
		<div
			class={`grid gap-5 ${event.image_url ? 'sm:grid-cols-[148px_minmax(0,1fr)] sm:gap-6' : 'max-w-2xl'}`}
		>
			{#if event.image_url}
				<EventArtwork
						eventId={event.id}
						sizes="(min-width: 768px) 50vw, 100vw"
					imageUrl={event.image_url}
					imageWidth={event.image_width}
					imageHeight={event.image_height}
					loading="eager"
					class="w-full sm:max-w-none"
				/>
			{/if}

			<div class="min-w-0">
				<div class={event.image_url ? undefined : 'flex items-start gap-3'}>
					{#if !event.image_url}
						<div
							class="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
						>
							<Calendar class="h-5 w-5" aria-hidden="true" />
						</div>
					{/if}
					<div class="min-w-0">
						<div class="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium tabular-nums">
							{#if eventKindLabel}
								<span data-event-kind={event.event_kind} class="inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]">{eventKindLabel}</span>
							{/if}
							<p class="text-primary">{dateStr}{' · '}{timeStr}</p>
						</div>
						<h3
							class="text-xl font-semibold tracking-[-0.02em] text-foreground sm:text-2xl"
						>
							{event.name}
						</h3>
						{#if commentary || summaryDescription}
							<p class="mt-1.5 max-w-[58ch] text-sm leading-relaxed text-muted-foreground">
								{commentary || summaryDescription}
							</p>
						{/if}
					</div>
				</div>

				<dl class="mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
					<div class="flex items-center gap-2.5">
						<MapPin class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
						<dd>{event.venue_neighborhood || event.venue_name || m.concierge_location_tba()}</dd>
					</div>
					<div class="flex items-center gap-2.5">
						<Ticket class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
						<dd>{priceDisplay}</dd>
					</div>
					{#if event.venue_name}
						<div class="flex items-center gap-2.5">
							<MapPin class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
							<dd>{event.venue_name}</dd>
						</div>
					{/if}
				</dl>

				{#if tips && tips.length > 0}
					<p class="mt-4 text-sm text-muted-foreground">{tips[0]}</p>
				{/if}

				<div class="mt-6 flex flex-wrap items-center gap-1.5">
					<SaveEventButton
						{responseId}
						eventId={event.id}
						eventName={event.name}
						size="sm"
						source={source}
					/>
					<a
						href={detailsHref}
						onclick={handleDetailsClick}
						class="inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium text-primary underline-offset-4 transition-colors hover:underline"
					>
						<Info class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						{m.concierge_event_details()}
					</a>
				</div>
			</div>
		</div>
	</div>
{:else}
	<!-- ============================================================================= -->
	<!-- DEFAULT VARIANT - The original collapsible card -->
	<!-- ============================================================================= -->
	<div class={source === 'chat' ? 'chat-card flex sm:hidden' : 'sm:hidden'}>
		{#if source === 'chat'}{@render thumbnail()}{/if}
		<!-- Mobile -->
		<article class="rounded-xl bg-card/60 px-3 py-3">
			<div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
				<h3 class="line-clamp-2 text-base font-medium leading-snug text-foreground">
					{event.name}
				</h3>
				<span
					class={`rounded-lg border px-2.5 py-1 text-xs font-medium tracking-wide ${isFree ? 'border-primary/20 bg-primary/15 text-primary' : 'border-border/50 bg-muted text-muted-foreground'}`}
				>
					{priceDisplay}
				</span>
			</div>

			<div class="mt-2 grid gap-1 text-xs text-muted-foreground">
				<p class="flex min-w-0 items-center gap-1.5">
					<MapPin class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
					<span class="truncate">
						{event.location_hidden
							? m.event_location_hidden()
							: event.venue_name || m.concierge_location_tba()}
					</span>
				</p>
			</div>

			<div class="mt-2 flex items-center gap-2">
				<p
					class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-primary tabular-nums"
				>
					{#if eventKindLabel}
						<span data-event-kind={event.event_kind} class="inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]">{eventKindLabel}</span>
					{/if}
					<span class="flex items-center gap-1.5">
						<Calendar class="h-3.5 w-3.5" aria-hidden="true" />
						{dateStr}
					</span>
					<span class="flex items-center gap-1.5">
						<Clock class="h-3.5 w-3.5" aria-hidden="true" />
						{timeStr}
					</span>
				</p>
				<div class="flex shrink-0 items-center gap-1">
					<SaveEventButton
						{responseId}
						eventId={event.id}
						eventName={event.name}
						size="sm"
						source={source}
						className="size-9"
					/>
					<a
						href={detailsHref}
						onclick={handleDetailsClick}
						class="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary underline-offset-4 transition-colors hover:underline"
					>
						<Info class="h-3.5 w-3.5" aria-hidden="true" />
						<span>{m.event_details_short()}</span>
					</a>
				</div>
			</div>
		</article>
	</div>

	<div class={source === 'chat' ? 'chat-card hidden sm:flex' : 'hidden sm:block'}>
		{#if source === 'chat'}{@render thumbnail()}{/if}
		<!-- Desktop -->
		<article class="border-b border-border/40 py-4 last:border-b-0">
			<div class="flex items-baseline justify-between gap-4">
				<h3
					class="min-w-0 truncate text-[15px] font-medium tracking-[-0.01em] text-foreground"
				>
					{event.name}
				</h3>
				<span class="shrink-0 text-sm font-medium text-foreground/85">{priceDisplay}</span>
			</div>

			<p class="mt-1 flex flex-nowrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
				<span class="shrink-0 font-medium text-primary tabular-nums">{dateStr}</span>
				<span aria-hidden="true" class="text-primary">·</span>
				<span class="shrink-0 font-medium text-primary tabular-nums">{timeStr}</span>
				<span aria-hidden="true">·</span>
				<span class="min-w-0 truncate">{placeLabel}</span>
			</p>

			{#if summaryDescription}
				<p class="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
					{summaryDescription}
				</p>
			{/if}

			{#if contextSegments.length > 0}
				<p class="mt-1.5 text-xs text-muted-foreground">
					{#each contextSegments as segment, index (segment)}
						{#if index > 0}
							<span aria-hidden="true" class="mx-1.5">·</span>
						{/if}
						{segment}
					{/each}
				</p>
			{/if}

			<div class="mt-3 flex flex-wrap items-center gap-1.5">
				<SaveEventButton
					{responseId}
					eventId={event.id}
					eventName={event.name}
					size="sm"
					showLabel
					source={source}
				/>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onclick={handleShare}
					aria-label={copied ? m.event_copied() : m.event_share()}
					class="h-7 px-2 text-xs text-muted-foreground hover:text-primary hover:bg-muted"
				>
					{#if copied}
						<Check class="h-3.5 w-3.5" />
					{:else}
						<Share2 class="h-3.5 w-3.5" />
					{/if}
					<span>{copied ? m.event_copied() : m.event_share()}</span>
				</Button>
				<Button
					href={detailsHref}
					variant="ghost"
					size="sm"
					onclick={handleDetailsClick}
					class="h-7 px-2 text-xs text-muted-foreground hover:text-primary hover:bg-muted"
				>
					<Info class="h-3.5 w-3.5" aria-hidden="true" />
					<span>{m.event_details_short()}</span>
				</Button>
				<!-- Comparison-list external actions are quiet outlines, not filled
				primaries: transparent at rest, lime border/text, a lime-tinted
				hover surface, and the shared Button focus ring. -->
				{#if externalUrl}
					<Button
						href={externalUrl}
						target="_blank"
						rel="noopener noreferrer"
						variant="outline"
						size="sm"
						onclick={handleExternalClick}
						class="ml-auto h-7 px-2 text-xs border-primary bg-transparent text-primary shadow-none hover:bg-primary-tint hover:text-primary"
					>
						<ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
						<span>{externalActionLabel}</span>
					</Button>
				{/if}
			</div>
		</article>
	</div>
{/if}

<style>
	.chat-card {
		align-items: flex-start;
		gap: 0.75rem;
	}

	.chat-card-art {
		width: 72px;
		flex-shrink: 0;
		padding-top: 0.75rem;
	}

	.chat-card > :global(article) {
		flex: 1;
		min-width: 0;
	}

	@media (width >= 40rem) {
		.chat-card {
			gap: 1rem;
		}

		.chat-card-art {
			width: 96px;
			padding-top: 1rem;
		}
	}
</style>
