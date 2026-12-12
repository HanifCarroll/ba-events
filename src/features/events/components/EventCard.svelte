<script lang="ts">
	import {
		Calendar,
		MapPin,
		ExternalLink,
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

	type EventCardItem = EventWithVenue & { recommendation_reason?: string };

	let {
		event,
		responseId,
		position,
		source = 'chat',
		variant = 'default',
		commentary,
		tips
	}: {
		event: EventCardItem;
		responseId?: string | undefined;
		/** Position in the list (0-indexed) for analytics */
		position?: number | undefined;
		/** Source context for analytics */
		source?: 'chat' | 'saved_page' | undefined;
		/** Card variant - hero is larger, always expanded, for single recommendations */
		variant?: 'default' | 'hero' | undefined;
		/** Personalized commentary about why this event fits */
		commentary?: string | undefined;
		/** Practical tips like "get there around 10pm" (hero variant) */
		tips?: string[] | undefined;
	} = $props();

	const locale = getLocale() as 'en' | 'es';
	const dateStr = $derived(formatShortDate(event.starts_at));
	const timeStr = $derived(formatEventCardTime(event, locale));
	const priceDisplay = $derived(
		event.payWhatYouCan
			? m.home_price_pay_what_you_can()
			: formatPrice(event.price, event.is_free, event.priceAdvance, locale)
	);
	const isFree = $derived(!event.payWhatYouCan && (event.is_free || event.price === 0));
	const summaryDescription = $derived(pickDescriptionSummary(event, locale));
	const recommendationReason = $derived(commentary?.trim() || event.recommendation_reason?.trim() || null);
	const hasDescription = $derived(Boolean(summaryDescription));
	const sourceLabel = $derived(getSourceLabel(event.source));
	const placeLabel = $derived(
		event.location_hidden
			? m.event_location_hidden()
			: [event.venue_name, event.venue_neighborhood].filter(Boolean).join(' · ') ||
				m.concierge_location_tba()
	);

	const externalUrl = $derived(getExternalEventUrl(event));
	const externalActionKind = $derived(getExternalActionKind(event.source));
	const externalActionLabel = $derived(getExternalActionLabel(externalActionKind, sourceLabel));
	const eventKindLabel = $derived(event.event_kind ? formatEventKind(event.event_kind, locale) : null);
	const contextSegments = $derived([
		...(sourceLabel ? [sourceLabel] : []),
		...(eventKindLabel ? [] : event.categories.slice(0, 2).map((category) => formatCategoryLabel(category, locale))),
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
	<a
		href={detailsHref}
		onclick={handleDetailsClick}
		tabindex="-1"
		aria-hidden="true"
		class="chat-card-art block"
	>
		{#if event.image_url}
			<EventArtwork
				eventId={event.id}
				imageUrl={event.image_url}
				imageWidth={event.image_width}
				imageHeight={event.image_height}
				sizes="96px"
				aspectRatio="4 / 5"
				blurFill
				class="w-full rounded-none! bg-[#1d1d23]!"
			/>
		{:else}
			<div class="grid aspect-[4/5] w-full place-items-center bg-[#1d1d23] text-muted-foreground">
				<Calendar class="size-6" />
			</div>
		{/if}
	</a>
{/snippet}

{#snippet kindChip()}
	{#if eventKindLabel}
		<span
			data-event-kind={event.event_kind}
			class="inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]"
		>
			{eventKindLabel}
		</span>
	{/if}
{/snippet}

{#if variant === 'hero'}
	<!-- ============================================================================= -->
	<!-- HERO VARIANT - Confident single recommendation                                -->
	<!-- ============================================================================= -->
	<article class="mt-4 border-y border-[#3b3b42] py-6">
		<div
			class={`grid gap-5 ${event.image_url ? 'sm:grid-cols-[176px_minmax(0,1fr)] sm:items-start sm:gap-6' : 'max-w-2xl'}`}
		>
			{#if event.image_url}
				<a
					href={detailsHref}
					onclick={handleDetailsClick}
					tabindex="-1"
					aria-hidden="true"
					class="block max-w-[220px] sm:max-w-none"
				>
					<EventArtwork
						eventId={event.id}
						sizes="(min-width: 640px) 176px, 220px"
						imageUrl={event.image_url}
						imageWidth={event.image_width}
						imageHeight={event.image_height}
						aspectRatio="4 / 5"
						blurFill
						loading="eager"
						class="w-full rounded-none! bg-[#1d1d23]!"
					/>
				</a>
			{/if}

			<div class="min-w-0">
				<div class="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums sm:text-sm">
					{@render kindChip()}
					<p class="text-[#d0ff36]">{dateStr}{' · '}{timeStr}</p>
				</div>

				<h3 class="font-display text-2xl leading-[1.1] font-semibold tracking-tight text-[#f6f6f7] sm:text-3xl">
					<a
						href={detailsHref}
						onclick={handleDetailsClick}
						class="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						{event.name}
					</a>
				</h3>

				<p class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#ccccd4]">
					<span>{placeLabel}</span>
					<span aria-hidden="true" class="text-[#6b6b75]">·</span>
					<span class={isFree ? 'font-semibold text-[#d0ff36]' : 'font-medium text-[#f6f6f7]'}>
						{priceDisplay}
					</span>
				</p>

				{#if recommendationReason}
					<p class="mt-3 max-w-[60ch] border-l-2 border-[#d0ff36]/60 pl-3 text-sm leading-relaxed text-[#eeeeef]">
						{recommendationReason}
					</p>
				{:else if summaryDescription}
					<p class="mt-3 max-w-[60ch] text-sm leading-relaxed text-[#ccccd4]">
						{summaryDescription}
					</p>
				{/if}

				{#if tips && tips.length > 0}
					<p class="mt-2.5 text-xs text-[#ccccd4]">{tips[0]}</p>
				{/if}

				<div class="mt-5 flex flex-wrap items-center gap-2">
					{#if externalUrl}
						<Button
							href={externalUrl}
							target="_blank"
							rel="noopener noreferrer"
							onclick={handleExternalClick}
							class="min-h-10 rounded-full border border-[#171a0c] bg-[#d0ff36] px-4 text-xs font-semibold text-[#171a0c] hover:bg-[#bde62f]"
						>
							<span>{externalActionLabel}</span>
							<ExternalLink class="size-3.5 shrink-0" aria-hidden="true" />
						</Button>
					{/if}
					<SaveEventButton
						{responseId}
						eventId={event.id}
						eventName={event.name}
						size="sm"
						showLabel
						source={source}
						className="h-10 w-auto rounded-full border border-[#3b3b42] bg-transparent px-3.5 text-xs font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
					/>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onclick={handleShare}
						aria-label={copied ? m.event_copied() : m.event_share()}
						class="h-10 rounded-full border border-[#3b3b42] bg-transparent px-3.5 text-xs font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
					>
						{#if copied}
							<Check class="size-3.5 text-[#d0ff36]" aria-hidden="true" />
						{:else}
							<Share2 class="size-3.5" aria-hidden="true" />
						{/if}
						<span>{copied ? m.event_copied() : m.event_share()}</span>
					</Button>
					<a
						href={detailsHref}
						onclick={handleDetailsClick}
						class="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<Info class="size-3.5 shrink-0" aria-hidden="true" />
						<span>{m.concierge_event_details()}</span>
					</a>
				</div>
			</div>
		</div>
	</article>
{:else}
	<!-- ============================================================================= -->
	<!-- DEFAULT VARIANT - Editorial comparison row                                    -->
	<!-- ============================================================================= -->
	<div class={source === 'chat' ? 'chat-card flex border-b border-[#3b3b42]/70 py-4 last:border-b-0 sm:hidden' : 'border-b border-[#3b3b42]/70 py-4 last:border-b-0 sm:hidden'}>
		{#if source === 'chat'}{@render thumbnail()}{/if}
		<!-- Mobile -->
		<article class="min-w-0 flex-1">
			<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums">
				{@render kindChip()}
				<span class="text-[#d0ff36]">{dateStr}{' · '}{timeStr}</span>
			</div>

			<h3 class="mt-1 line-clamp-2 text-base leading-snug font-semibold text-[#f6f6f7]">
				<a
					href={detailsHref}
					onclick={handleDetailsClick}
					class="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					{event.name}
				</a>
			</h3>

			<p class="mt-1 flex items-center gap-1.5 text-xs text-[#ccccd4]">
				<MapPin class="size-3.5 shrink-0 text-[#8f8f9b]" aria-hidden="true" />
				<span class="truncate">{placeLabel}</span>
			</p>

			<p class="mt-0.5 text-xs font-medium {isFree ? 'text-[#d0ff36]' : 'text-[#f6f6f7]'}">
				{priceDisplay}
			</p>

			{#if recommendationReason}
				<p class="mt-2 border-l-2 border-[#d0ff36]/60 pl-2.5 text-xs leading-relaxed text-[#eeeeef]">
					{recommendationReason}
				</p>
			{:else if summaryDescription}
				<p class="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#ccccd4]">
					{summaryDescription}
				</p>
			{/if}

			<div class="mt-2.5 flex flex-wrap items-center gap-1.5">
				{#if externalUrl}
					<a
						href={externalUrl}
						target="_blank"
						rel="noopener noreferrer"
						onclick={handleExternalClick}
						class="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#d0ff36]/60 bg-[#29320c] px-3 text-xs font-medium text-[#d0ff36] transition-colors hover:border-[#d0ff36]"
					>
						<span>{externalActionLabel}</span>
						<ExternalLink class="size-3 shrink-0" aria-hidden="true" />
					</a>
				{/if}
				<a
					href={detailsHref}
					onclick={handleDetailsClick}
					class="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#3b3b42] px-3 text-xs font-medium text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36]"
				>
					<Info class="size-3.5 shrink-0" aria-hidden="true" />
					<span>{m.event_details_short()}</span>
				</a>
				<SaveEventButton
					{responseId}
					eventId={event.id}
					eventName={event.name}
					size="sm"
					source={source}
					className="size-9 rounded-full border border-[#3b3b42] text-[#f6f6f7] hover:border-[#d0ff36] hover:text-[#d0ff36]"
				/>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					onclick={handleShare}
					aria-label={copied ? m.event_copied() : m.event_share()}
					class="size-9 rounded-full border border-[#3b3b42] text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
				>
					{#if copied}
						<Check class="size-3.5 text-[#d0ff36]" aria-hidden="true" />
					{:else}
						<Share2 class="size-3.5" aria-hidden="true" />
					{/if}
				</Button>
			</div>
		</article>
	</div>

	<div class={source === 'chat' ? 'chat-card hidden border-b border-[#3b3b42]/70 py-4 last:border-b-0 sm:flex' : 'hidden border-b border-[#3b3b42]/70 py-4 last:border-b-0 sm:block'}>
		{#if source === 'chat'}{@render thumbnail()}{/if}
		<!-- Desktop -->
		<article class="min-w-0 flex-1">
			<div class="flex items-start justify-between gap-4">
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums">
						{@render kindChip()}
						<span class="text-[#d0ff36]">{dateStr}{' · '}{timeStr}</span>
						<span aria-hidden="true" class="text-[#6b6b75]">·</span>
						<span class="truncate font-normal text-[#ccccd4]">{placeLabel}</span>
					</div>
					<h3 class="mt-1 line-clamp-2 text-base leading-snug font-semibold tracking-[-0.01em] text-[#f6f6f7]">
						<a
							href={detailsHref}
							onclick={handleDetailsClick}
							class="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
						>
							{event.name}
						</a>
					</h3>
				</div>
				<span class="shrink-0 pt-0.5 text-sm font-semibold {isFree ? 'text-[#d0ff36]' : 'text-[#f6f6f7]'}">
					{priceDisplay}
				</span>
			</div>

			{#if recommendationReason}
				<p class="mt-2 border-l-2 border-[#d0ff36]/60 pl-3 text-sm leading-relaxed text-[#eeeeef]">
					{recommendationReason}
				</p>
			{:else if summaryDescription}
				<p class="mt-1.5 line-clamp-2 text-sm leading-relaxed text-[#ccccd4]">
					{summaryDescription}
				</p>
			{/if}

			{#if contextSegments.length > 0}
				<p class="mt-1.5 text-xs text-[#8f8f9b]">
					{#each contextSegments as segment, index (segment)}
						{#if index > 0}
							<span aria-hidden="true" class="mx-1.5">·</span>
						{/if}
						{segment}
					{/each}
				</p>
			{/if}

			<div class="mt-3 flex flex-wrap items-center gap-2">
				<SaveEventButton
					{responseId}
					eventId={event.id}
					eventName={event.name}
					size="sm"
					showLabel
					source={source}
					className="h-9 w-auto rounded-full border border-[#3b3b42] bg-transparent px-3 text-xs font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
				/>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onclick={handleShare}
					aria-label={copied ? m.event_copied() : m.event_share()}
					class="h-9 rounded-full border border-[#3b3b42] bg-transparent px-3 text-xs font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
				>
					{#if copied}
						<Check class="size-3.5 text-[#d0ff36]" aria-hidden="true" />
					{:else}
						<Share2 class="size-3.5" aria-hidden="true" />
					{/if}
					<span>{copied ? m.event_copied() : m.event_share()}</span>
				</Button>
				<Button
					href={detailsHref}
					variant="ghost"
					size="sm"
					onclick={handleDetailsClick}
					class="h-9 rounded-full border border-[#3b3b42] bg-transparent px-3 text-xs font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
				>
					<Info class="size-3.5" aria-hidden="true" />
					<span>{m.event_details_short()}</span>
				</Button>
				{#if externalUrl}
					<Button
						href={externalUrl}
						target="_blank"
						rel="noopener noreferrer"
						variant="outline"
						size="sm"
						onclick={handleExternalClick}
						class="ml-auto h-9 rounded-full border-[#d0ff36]/70 bg-transparent px-3.5 text-xs font-medium text-[#d0ff36] shadow-none hover:border-[#d0ff36] hover:bg-[#29320c] hover:text-[#d0ff36]"
					>
						<span>{externalActionLabel}</span>
						<ExternalLink class="size-3.5" aria-hidden="true" />
					</Button>
				{/if}
			</div>
		</article>
	</div>
{/if}

<style>
	.chat-card {
		align-items: flex-start;
		gap: 0.875rem;
	}

	.chat-card-art {
		width: 76px;
		flex-shrink: 0;
	}

	.chat-card > :global(article) {
		flex: 1;
		min-width: 0;
	}

	@media (width >= 40rem) {
		.chat-card {
			gap: 1.125rem;
		}

		.chat-card-art {
			width: 96px;
		}
	}
</style>
