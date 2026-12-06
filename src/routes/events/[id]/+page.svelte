<script lang="ts">
	import { browser } from '$app/env';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		ArrowLeft,
		Calendar,
		MapPin,
		ExternalLink,
		Share2,
		Check,
		Ticket,
		UsersRound,
		Mic2
	} from 'lucide-svelte';
	import SaveEventButton from '#features/events/components/SaveEventButton.svelte';
	import EventArtwork from '#features/events/components/EventArtwork.svelte';
	import { renderMarkdown } from '#features/events/lib/render-markdown.ts';
	import { Button } from '#shared/ui/button/index.ts';
	import { Badge } from '#shared/ui/badge/index.ts';
	import { formatDoorsTime, formatEventTime, formatShortDate } from '#shared/lib/utils/formatting.ts';
	import { getEventUrl, resolveSiteUrl } from '#shared/lib/utils/url.ts';
	import { openMapsUrl } from '#shared/lib/utils/maps.ts';
	import { track, trackAgendaCardClick, trackEventAgendaClick } from '#shared/lib/analytics.ts';
	import { barrioPaths, type RelatedEventAgenda } from '#features/discovery/lib/place-pages.ts';
	import { formatPrice } from '#features/events/lib/format-price.ts';
	import { formatTime } from '#shared/lib/utils/formatting.ts';
	import { HOME_ARTWORK_SIZES } from '#features/events/lib/artwork-delivery.ts';
	import type { buildEventDetailData } from '#features/events/lib/event-detail-data.ts';
	import { getEventResponseId } from '#features/events/lib/event-detail-navigation.ts';
	import { getLocale } from '#paraglide/runtime.js';
	import { pickDisplayDescription } from '#features/events/lib/description-presentation.ts';
	import {
		getExternalActionKind,
		getExternalActionLabel,
		getExternalEventUrl,
		getExternalLinkType,
		getSourceLabel
	} from '#features/events/lib/source-presentation.ts';
	import { getDistinctVenueAddress } from '#features/events/lib/location-presentation.ts';
	import { formatPaidPrice } from '#features/events/lib/format-price.ts';
	import { buildEventSummary, formatCategoryLabel, formatEventKind } from '#features/events/lib/event-summary.ts';
	import { EVENT_KIND_TOPIC_HREF } from '#shared/lib/event-kind.ts';
	import * as m from '#paraglide/messages.js';
	import type { PageProps } from './$types';

	let {
		data,
		isChatOverlay = false
	}: Omit<PageProps, 'data'> & {
		data: ReturnType<typeof buildEventDetailData> & Partial<Pick<PageProps['data'], 'agendaFollowUp' | 'relatedAgenda'>>;
		isChatOverlay?: boolean;
	} = $props();

	const event = $derived(data.event);
	const followUp = $derived(isChatOverlay ? undefined : data.agendaFollowUp);
	const relatedAgenda = $derived(isChatOverlay ? null : (data.relatedAgenda ?? null));
	const responseId = $derived(getEventResponseId(page.state, event.id));
	const locale = getLocale() as 'en' | 'es';
	const ogLocale = locale === 'es' ? 'es_AR' : 'en_US';
	const ogAlternateLocale = locale === 'es' ? 'en_US' : 'es_AR';
	const eventImageAlt = $derived(
		locale === 'es' ? `Imagen de ${event.name}` : `Image for ${event.name}`
	);
	const fromChat = $derived(isChatOverlay || page.url.searchParams.get('from') === 'chat');

	const dateStr = $derived(formatShortDate(event.starts_at));
	const performerNames = $derived(event.performers?.map(({ name }) => name).join(', '));

	const externalEventUrl = $derived(getExternalEventUrl(event));

	const mapUrl = $derived.by(() => {
		if (event.location_hidden) return null;
		const address = event.venue_address || event.venue_name;
		if (!address) return null;
		return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${address}, Buenos Aires, Argentina`)}`;
	});

	const shareUrl = $derived(getEventUrl(event.id));
	const displayDescription = $derived(pickDisplayDescription(event, locale));
	const hasDescription = $derived(Boolean(displayDescription?.trim()));
	const sourceLabel = $derived(getSourceLabel(event.source));
	const externalActionKind = $derived(getExternalActionKind(event.source));
	const sourceCtaLabel = $derived(
		getExternalActionLabel(externalActionKind, sourceLabel)
	);
	const distinctVenueAddress = $derived(
		getDistinctVenueAddress(event.venue_name, event.venue_address)
	);
	const priceDisplay = $derived(
		event.is_free
			? m.event_free()
			: event.price === null
				? null
				: formatPaidPrice(event.price, event.priceAdvance && !event.payWhatYouCan, locale)
	);
	const hasKnownPrice = $derived(event.is_free || event.price !== null);
	const eventKindLabel = $derived(event.event_kind ? formatEventKind(event.event_kind, locale) : null);
	const eventKindTopicHref = $derived(
		!isChatOverlay && event.event_kind ? EVENT_KIND_TOPIC_HREF[event.event_kind] ?? null : null
	);

	let copied = $state(false);

	const handleShare = async () => {
		if (navigator.share) {
			try {
				await navigator.share({
					title: event.name,
					text: buildEventSummary(event, locale),
					url: shareUrl
				});
				return;
			} catch {
				// fall back to clipboard
			}
		}

		await navigator.clipboard.writeText(shareUrl);
		copied = true;
		setTimeout(() => {
			copied = false;
		}, 2000);
	};

	const handleExternalLink = () => {
		if (!externalEventUrl) return;
		track('event:link_clicked', {
			...(responseId ? { response_id: responseId } : {}),
			event_id: event.id,
			link_type: getExternalLinkType(externalActionKind)
		});
		window.open(externalEventUrl, '_blank', 'noopener,noreferrer');
	};

	const handleBackToChat = () => {
		if (isChatOverlay) {
			if (page.state.selectedEvent && browser && history.length > 1) {
				history.back();
			} else {
				void goto(page.url.pathname, {
					replace: true,
					reset: false
				});
			}
			return;
		}

		if (browser && history.length > 1) {
			history.back();
			return;
		}

		void goto('/');
	};
</script>

<svelte:head>
	<title>{data.meta.title}</title>
	<meta name="description" content={data.meta.description} />
	<meta property="og:type" content="event" />
	<meta property="og:site_name" content="BA Eventos" />
	<meta property="og:title" content={data.event.name} />
	<meta property="og:description" content={data.meta.description} />
	<meta property="og:image" content={data.meta.imageUrl} />
	<meta property="og:image:alt" content={eventImageAlt} />
	<meta property="og:url" content={data.meta.eventUrl} />
	<meta property="og:locale" content={ogLocale} />
	<meta property="og:locale:alternate" content={ogAlternateLocale} />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={data.event.name} />
	<meta name="twitter:description" content={data.meta.description} />
	<meta name="twitter:image" content={data.meta.imageUrl} />
	<meta name="twitter:image:alt" content={eventImageAlt} />
	<link rel="canonical" href={data.meta.eventUrl} />
	{@html '<script type="application/ld+json">' +
		JSON.stringify(data.meta.jsonLd).replace(/</g, '\\u003c') +
		'</' +
		'script>'}
</svelte:head>

{#snippet agendaLink(agenda: NonNullable<typeof followUp>)}
	<div>
		{#if agenda.ended}<p class="text-sm text-muted-foreground">{m.event_ended()}</p>{/if}
		<a
			href={agenda.href}
			hreflang="es"
			data-sveltekit-reload={locale === 'en' ? '' : undefined}
			onclick={() => trackEventAgendaClick(event.id, agenda.kind)}
			class="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4 hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
		>{agenda.kind === 'barrio' && event.venue_neighborhood ? m.event_barrio_agenda({ barrio: event.venue_neighborhood }) : m.event_weekly_agenda()}</a>
	</div>
{/snippet}

<div class="h-full overflow-y-auto">
	<div class="relative px-5 py-5 sm:px-6 sm:py-6">
		<div class="mx-auto max-w-4xl">
			{#if fromChat}
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onclick={handleBackToChat}
					class="-ml-3 mb-5 min-h-11 text-primary underline-offset-4 hover:bg-transparent hover:text-primary hover:underline"
				>
					<ArrowLeft class="h-4 w-4" aria-hidden="true" />
					{m.event_back_to_chat()}
				</Button>
			{/if}

			<div
				class={event.image_url
					? 'grid gap-6 md:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)] md:items-start md:gap-8'
					: 'max-w-2xl'}
			>
				{#if event.image_url}
					<EventArtwork
						eventId={event.id}
						sizes="(min-width: 768px) 50vw, 100vw"
						imageUrl={resolveSiteUrl(event.image_url)}
						imageWidth={event.image_width}
						imageHeight={event.image_height}
						alt={event.name}
						loading="eager"
						fetchpriority="high"
						class="w-full rounded-2xl"
					/>
				{/if}

				<section class="min-w-0 space-y-5" aria-labelledby="event-title">
					<div class="space-y-3">
						<div class="flex flex-wrap items-center gap-2 text-xs">
							{#if sourceLabel}
								<Badge class="bg-muted text-muted-foreground border-border/60">
									{sourceLabel}
								</Badge>
							{/if}
							{#if !hasDescription}
								<Badge class="bg-amber-400/10 text-amber-300 border-amber-400/30">
									{m.event_limited_info()}
								</Badge>
							{/if}
							{#if eventKindLabel}
								{#if eventKindTopicHref}
									<a
										href={eventKindTopicHref}
										hreflang="es"
										data-sveltekit-reload={locale === 'en' ? '' : undefined}
										data-event-kind={event.event_kind}
										class="inline-flex w-fit shrink-0 items-center justify-center rounded-full border border-primary/60 bg-transparent px-2.5 py-0.5 text-xs font-medium text-primary whitespace-nowrap transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
									>
										{eventKindLabel}
									</a>
								{:else}
									<Badge data-event-kind={event.event_kind} class="bg-transparent text-primary border-primary/60">
										{eventKindLabel}
									</Badge>
								{/if}
							{:else}
								{#each event.categories as category (category)}
									<Badge class="bg-transparent text-primary border-primary/60">
										{formatCategoryLabel(category, locale)}
									</Badge>
								{/each}
							{/if}
						</div>

						<h1
							id="event-title"
							class="text-balance text-2xl font-semibold leading-[1.08] tracking-[-0.035em] text-foreground"
						>
							{event.name}
						</h1>
					</div>

					<dl class="space-y-3 text-sm text-muted-foreground">
						<div class="flex items-start gap-3 font-medium text-primary">
							<Calendar class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
							<dd>
								{#if event.time_tba}
									{dateStr} ·
									{#if event.doors_at}<time datetime={event.doors_at}>{formatDoorsTime(event.doors_at, event.starts_at)}</time>{:else}{m.concierge_time_tba()}{/if}
								{:else}
									{formatEventTime(event.starts_at, event.ends_at)}
									{#if event.doors_at}<time class="block" datetime={event.doors_at}>{formatDoorsTime(event.doors_at, event.starts_at)}</time>{/if}
								{/if}
							</dd>
						</div>

						{#if event.location_hidden || event.venue_name || event.venue_neighborhood}
							<div class="flex items-start gap-3">
								<MapPin class="mt-0.5 h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
								<dd class="min-w-0">
									{#if event.location_hidden}
										{m.event_location_hidden()}
									{:else}
										<span class="block text-foreground/90">
											{event.venue_name || event.venue_neighborhood}
										</span>
										{#if distinctVenueAddress}
											<span class="mt-0.5 block">{distinctVenueAddress}</span>
										{/if}
									{/if}
								</dd>
							</div>
						{/if}

						{#if event.organizer_name}
							<div class="flex items-start gap-3">
								<UsersRound class="mt-0.5 h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
								<dd>{m.event_organized_by({ name: event.organizer_name })}</dd>
							</div>
						{/if}
						{#if performerNames}
							<div class="flex items-start gap-3">
								<Mic2 class="mt-0.5 h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
								<dd>{m.event_with_performers({ names: performerNames })}</dd>
							</div>
						{/if}

						{#if hasKnownPrice}
							<div class="flex items-start gap-3">
								<Ticket class="mt-0.5 h-4 w-4 shrink-0 text-primary/70" aria-hidden="true" />
								<dd>{priceDisplay}</dd>
							</div>
						{/if}
					</dl>

					<div class="space-y-2.5">
						{#if followUp?.ended}{@render agendaLink(followUp)}{/if}
						<Button
							type="button"
							size="lg"
							disabled={!externalEventUrl}
							onclick={handleExternalLink}
							class="min-h-11 w-full border border-primary-foreground font-semibold hover:bg-primary-hover focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring"
						>
							<ExternalLink class="h-4 w-4" />
							{sourceCtaLabel}
						</Button>
						{#if followUp && !followUp.ended}{@render agendaLink(followUp)}{/if}

						<div class="grid grid-cols-3 gap-2">
							<SaveEventButton
								{responseId}
								eventId={event.id}
								eventName={event.name}
								source="event_detail"
								showLabel
								className="border border-border bg-transparent text-primary hover:border-primary hover:bg-primary-tint"
							/>
							<Button
								type="button"
								variant="ghost"
								onclick={handleShare}
								aria-label={copied ? m.event_copied() : m.event_share()}
								class="h-9 min-w-0 border border-border bg-transparent px-2 text-primary hover:border-primary hover:bg-primary-tint hover:text-primary"
							>
								{#if copied}
									<Check class="h-4 w-4" />
								{:else}
									<Share2 class="h-4 w-4" />
								{/if}
								<span class="truncate">{copied ? m.event_copied() : m.event_share()}</span>
							</Button>
							<Button
								type="button"
								variant="ghost"
								disabled={!mapUrl}
								onclick={() => mapUrl && openMapsUrl(mapUrl)}
								aria-label={m.event_open_maps()}
								class="h-9 min-w-0 border border-border bg-transparent px-2 text-primary hover:border-primary hover:bg-primary-tint hover:text-primary"
							>
								<MapPin class="h-4 w-4" />
								<span class="truncate">{m.event_maps()}</span>
							</Button>
						</div>
					</div>
				</section>
			</div>

			{#snippet relatedEvents(agenda: RelatedEventAgenda)}
				{@const heading = agenda.scope === 'barrio' && agenda.barrio
					? (locale === 'es' ? `Próximos eventos en ${agenda.barrio}` : `Upcoming in ${agenda.barrio}`)
					: agenda.scope === 'nearby' && agenda.barrio
						? (locale === 'es' ? `Cerca de ${agenda.barrio} esta semana` : `Near ${agenda.barrio} this week`)
						: (locale === 'es' ? 'Esta semana en Buenos Aires' : 'This week in Buenos Aires')}
				<section data-section="related-events" aria-labelledby="related-events-heading" class="mt-6 space-y-4">
					<h2 id="related-events-heading" class="text-lg font-semibold tracking-tight text-foreground">{heading}</h2>
					<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
						{#each agenda.cards as item (item.id)}
							{@const itemBarrio = !item.location_hidden && !item.location_tba && item.venue_neighborhood && barrioPaths.get(item.venue_neighborhood) ? item.venue_neighborhood : null}
							{@const itemVenue = item.location_hidden ? m.event_location_hidden() : [item.venue_name, itemBarrio].filter(Boolean).join(' · ') || m.concierge_location_tba()}
							{@const itemPrice = item.payWhatYouCan ? m.home_price_pay_what_you_can() : formatPrice(item.price, item.is_free, item.priceAdvance, locale)}
							<article class="group overflow-hidden rounded-xl border border-border bg-card transition hover:border-primary/60">
								<a
									href={`/events/${item.id}`}
									onclick={() => trackAgendaCardClick(item.id, 'event_detail', 'event_detail')}
									class="flex gap-3 p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
								>
									{#if item.image_url}
										<div class="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-muted">
											<EventArtwork
												imageUrl={item.image_url}
												eventId={item.id}
												alt=""
												sizes={HOME_ARTWORK_SIZES}
												crop={true}
												class="h-full w-full"
											/>
										</div>
									{/if}
									<div class="min-w-0 flex-1 space-y-1">
										<div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium">
											{#if item.event_kind}
												<span data-event-kind={item.event_kind} class="inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[10px] leading-none font-medium text-[#ccccd4]">{formatEventKind(item.event_kind, locale)}</span>
											{/if}
											<p class="text-primary">
												{formatShortDate(item.starts_at)}{#if !item.time_tba && !item.is_all_day}{' · '}{formatTime(item.starts_at)}{/if}
											</p>
										</div>
										<h3 class="line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:text-primary">{item.name}</h3>
										<p class="truncate text-xs text-muted-foreground">{itemVenue}{#if itemPrice} · {itemPrice}{/if}</p>
									</div>
								</a>
							</article>
						{/each}
					</div>
				</section>
			{/snippet}

			{#if followUp?.ended && relatedAgenda?.cards.length}
				{@render relatedEvents(relatedAgenda)}
			{/if}

			{#if hasDescription}
				<div class="mt-6 rounded-2xl border border-border bg-card p-5 sm:p-6 space-y-4">
					<div
						use:renderMarkdown={displayDescription}
						class="mx-auto max-w-[70ch] text-sm prose prose-sm prose-warm leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_p]:my-3 [&_ul]:my-3 [&_ol]:my-3 [&_strong]:text-foreground [&_strong]:font-semibold"
					></div>
				</div>
			{/if}

			{#if !followUp?.ended && relatedAgenda?.cards.length}
				{@render relatedEvents(relatedAgenda)}
			{/if}
		</div>
	</div>
</div>
