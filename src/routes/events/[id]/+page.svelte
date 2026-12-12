<script lang="ts">
	import { browser } from '$app/env';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		ArrowLeft,
		ArrowRight,
		ArrowUpRight,
		ExternalLink,
		MessageCircle,
		Share2,
		Check,
		UsersRound,
		Mic2
	} from 'lucide-svelte';
	import SaveEventButton from '#features/events/components/SaveEventButton.svelte';
	import EventArtwork from '#features/events/components/EventArtwork.svelte';
	import EventBackgroundCard from '#features/events/components/EventBackgroundCard.svelte';
	import ReportEventIssue from '#features/events/components/ReportEventIssue.svelte';
	import { renderMarkdownToHtml } from '#features/events/lib/render-markdown.ts';
	import { Button } from '#shared/ui/button/index.ts';
	import { Badge } from '#shared/ui/badge/index.ts';
	import { chatState } from '#features/chat/state/chat.svelte.ts';
	import { formatDoorsTime, formatEventTime, formatShortDate, formatTime } from '#shared/lib/utils/formatting.ts';
	import { getEventUrl, resolveSiteUrl } from '#shared/lib/utils/url.ts';
	import { openMapsUrl } from '#shared/lib/utils/maps.ts';
	import { track, trackAgendaCardClick, trackEventAgendaClick } from '#shared/lib/analytics.ts';
	import { barrioPaths, type RelatedEventAgenda } from '#features/discovery/lib/place-pages.ts';
	import { formatPaidPrice, formatPrice } from '#features/events/lib/format-price.ts';
	import { HOME_ARTWORK_SIZES } from '#features/events/lib/artwork-delivery.ts';
	import type { buildEventDetailData } from '#features/events/lib/event-detail-data.ts';
	import { normalizeInstagramHandle } from '#shared/lib/utils/instagram.ts';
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
	import { buildEventSummary, formatCategoryLabel, formatEventKind } from '#features/events/lib/event-summary.ts';
	import { EVENT_KIND_TOPIC_HREF } from '#shared/lib/event-kind.ts';
	import * as m from '#paraglide/messages.js';
	import type { PageProps } from './$types';

	let {
		data,
		isChatOverlay = false
	}: Omit<PageProps, 'data'> & {
		data: ReturnType<typeof buildEventDetailData> & Partial<Pick<PageProps['data'], 'agendaFollowUp' | 'relatedAgenda' | 'background'>>;
		isChatOverlay?: boolean;
	} = $props();

	const event = $derived(data.event);
	const followUp = $derived(isChatOverlay ? undefined : data.agendaFollowUp);
	const relatedAgenda = $derived(isChatOverlay ? null : (data.relatedAgenda ?? null));
	const background = $derived(data.background ?? null);
	const responseId = $derived(getEventResponseId(page.state, event.id));
	const locale = $derived(getLocale() as 'en' | 'es');
	const ogLocale = $derived(locale === 'es' ? 'es_AR' : 'en_US');
	const ogAlternateLocale = $derived(locale === 'es' ? 'en_US' : 'es_AR');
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
	const descriptionHtml = $derived(renderMarkdownToHtml(displayDescription));
	const hasDescription = $derived(Boolean(displayDescription?.trim()));
	const sourceLabel = $derived(getSourceLabel(event.source));
	const externalActionKind = $derived(getExternalActionKind(event.source));
	const sourceCtaLabel = $derived(
		getExternalActionLabel(externalActionKind, sourceLabel)
	);
	const distinctVenueAddress = $derived(
		getDistinctVenueAddress(event.venue_name, event.venue_address)
	);
	const venueInstagramHandle = $derived(
		!event.location_hidden && !event.location_tba
			? normalizeInstagramHandle(event.venue_instagram_handle)
			: null
	);
	const venueInstagramUrl = $derived(
		venueInstagramHandle ? `https://www.instagram.com/${venueInstagramHandle}/` : null
	);
	const priceDisplay = $derived(
		event.is_free
			? m.event_free()
			: event.price === null
				? null
				: formatPaidPrice(event.price, event.priceAdvance && !event.payWhatYouCan, locale)
	);
	const hasKnownPrice = $derived(event.is_free || event.price !== null);
	const hasVenueInfo = $derived(Boolean(event.location_hidden || event.venue_name || event.venue_neighborhood));
	const hasFacts = $derived(Boolean(hasVenueInfo || hasKnownPrice || event.organizer_name || performerNames));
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

	const handleAskAboutEvent = () => {
		chatState.pinEvent({
			id: event.id,
			name: event.name,
			starts_at: event.starts_at,
			time_tba: event.time_tba,
			is_all_day: event.is_all_day,
			doors_at: event.doors_at,
			venue_name: event.location_hidden ? null : event.venue_name,
			venue_neighborhood: event.location_hidden ? null : event.venue_neighborhood,
			price: event.price,
			is_free: event.is_free,
			priceAdvance: event.priceAdvance,
			payWhatYouCan: event.payWhatYouCan,
			image_url: event.image_url ? resolveSiteUrl(event.image_url) : null,
			image_width: event.image_width,
			image_height: event.image_height
		});
		void goto('/chat');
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

{#snippet metaChips()}
	{#if eventKindLabel}
		{#if eventKindTopicHref}
			<a
				href={eventKindTopicHref}
				hreflang="es"
				data-sveltekit-reload={locale === 'en' ? '' : undefined}
				data-event-kind={event.event_kind}
				class="inline-flex min-h-8 shrink-0 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium whitespace-nowrap text-[#ccccd4] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
			>
				{eventKindLabel}
			</a>
		{:else}
			<span
				data-event-kind={event.event_kind}
				class="inline-flex min-h-7 shrink-0 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium whitespace-nowrap text-[#ccccd4]"
			>
				{eventKindLabel}
			</span>
		{/if}
	{:else}
		{#each event.categories as category (category)}
			<span class="inline-flex min-h-7 shrink-0 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium whitespace-nowrap text-[#ccccd4]">
				{formatCategoryLabel(category, locale)}
			</span>
		{/each}
	{/if}
	{#if sourceLabel}
		<span class="text-xs text-[#8f8f9b]">{m.event_via_source({ source: sourceLabel })}</span>
	{/if}
	{#if !hasDescription}
		<Badge class="border-amber-400/30 bg-amber-400/10 text-amber-300">
			{m.event_limited_info()}
		</Badge>
	{/if}
{/snippet}

{#snippet agendaLink(agenda: NonNullable<typeof followUp>)}
	<div class={agenda.ended ? 'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[#3b3b42] bg-[#19191d] px-4 py-2' : ''}>
		{#if agenda.ended}<p class="text-sm text-[#ccccd4]">{m.event_ended()}</p>{/if}
		<a
			href={agenda.href}
			hreflang="es"
			data-sveltekit-reload={locale === 'en' ? '' : undefined}
			onclick={() => trackEventAgendaClick(event.id, agenda.kind)}
			class="inline-flex min-h-11 items-center text-sm font-medium text-[#d0ff36] underline underline-offset-4 hover:text-[#bde62f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
		>{agenda.kind === 'barrio' && event.venue_neighborhood ? m.event_barrio_agenda({ barrio: event.venue_neighborhood }) : m.event_weekly_agenda()}</a>
	</div>
{/snippet}

{#snippet descriptionBody()}
	<div
		data-section="event-description"
		class="prose prose-warm max-w-[64ch] text-base leading-[1.68] text-[#d5d5db] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_ol]:my-4 [&_p]:my-4 [&_strong]:font-semibold [&_strong]:text-[#f6f6f7] [&_ul]:my-4"
	>
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdownToHtml escapes all raw HTML and restricts URL schemes -->
		{@html descriptionHtml}
	</div>
{/snippet}

{#snippet relatedEvents(agenda: RelatedEventAgenda)}
	{@const heading = agenda.scope === 'barrio' && agenda.barrio
		? (locale === 'es' ? `Próximos eventos en ${agenda.barrio}` : `Upcoming in ${agenda.barrio}`)
		: agenda.scope === 'nearby' && agenda.barrio
			? (locale === 'es' ? `Cerca de ${agenda.barrio} esta semana` : `Near ${agenda.barrio} this week`)
			: (locale === 'es' ? 'Esta semana en Buenos Aires' : 'This week in Buenos Aires')}
	{@const relatedIsBarrio = Boolean(
		(agenda.scope === 'barrio' || agenda.scope === 'nearby') &&
			agenda.barrio &&
			agenda.href.startsWith('/agenda/barrio/')
	)}
	{@const relatedHref = relatedIsBarrio ? agenda.href : '/agenda/esta-semana'}
	{@const relatedLabel = relatedIsBarrio && agenda.barrio
		? m.event_view_all_barrio({ barrio: agenda.barrio })
		: m.event_view_more_events()}
	<section
		data-section="related-events"
		aria-labelledby="related-events-heading"
		class="mt-16"
	>
		<div class="mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
			<h2
				id="related-events-heading"
				class="font-display text-2xl font-semibold tracking-tight text-[#f6f6f7] sm:text-3xl"
			>
				{heading}
			</h2>
			{#if !followUp?.ended}
				<a
					href={relatedHref}
					hreflang="es"
					data-sveltekit-reload={locale === 'en' ? '' : undefined}
					onclick={() => trackEventAgendaClick(event.id, relatedIsBarrio ? 'barrio' : 'city')}
					class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:text-[#bde62f] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					<span>{relatedLabel}</span>
					<ArrowRight class="size-4 shrink-0" aria-hidden="true" />
				</a>
			{/if}
		</div>
		<div class="grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
			{#each agenda.cards as item (item.id)}
				{@const itemBarrio = !item.location_hidden && !item.location_tba && item.venue_neighborhood && barrioPaths.get(item.venue_neighborhood) ? item.venue_neighborhood : null}
				{@const itemVenue = item.location_hidden ? m.event_location_hidden() : [item.venue_name, itemBarrio].filter(Boolean).join(' · ') || m.concierge_location_tba()}
				{@const itemPrice = item.payWhatYouCan ? m.home_price_pay_what_you_can() : formatPrice(item.price, item.is_free, item.priceAdvance, locale)}
				<article class="group flex min-w-0 flex-col pb-2">
					<a
						href={`/events/${item.id}`}
						onclick={() => trackAgendaCardClick(item.id, 'event_detail', 'event_detail')}
						class="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring"
					>
						{#if item.image_url}
							<EventArtwork
								imageUrl={item.image_url}
								eventId={item.id}
								alt=""
								sizes={HOME_ARTWORK_SIZES}
								aspectRatio="4 / 5"
								blurFill
								class="w-full rounded-none! bg-[#1d1d23]!"
							/>
						{/if}
						<div class="space-y-1.5 pt-3">
							<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium tabular-nums">
								{#if item.event_kind}
									<span
										data-event-kind={item.event_kind}
										class="inline-flex items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[#ccccd4]"
									>
										{formatEventKind(item.event_kind, locale)}
									</span>
								{/if}
								<p class="text-[#d0ff36]">
									{formatShortDate(item.starts_at)}{#if !item.time_tba && !item.is_all_day}{' · '}{formatTime(item.starts_at)}{/if}
								</p>
							</div>
							<h3 class="line-clamp-2 text-base leading-tight font-semibold text-[#f6f6f7] group-hover:underline">
								{item.name}
							</h3>
							<p class="truncate text-xs text-[#ccccd4]">
								{itemVenue}{#if itemPrice}{' · '}{itemPrice}{/if}
							</p>
						</div>
					</a>
				</article>
			{/each}
		</div>
	</section>
{/snippet}

<div class="h-full overflow-y-auto bg-[#101012] text-[#f6f6f7]">
	<div class="mx-auto w-full max-w-[90rem] px-4 pt-4 pb-12 sm:px-8 sm:pt-6 lg:px-8 xl:px-12 lg:pt-8">
		<div class="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
			{#if fromChat}
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onclick={handleBackToChat}
					class="-ml-3 min-h-11 text-primary underline-offset-4 hover:bg-transparent hover:text-primary hover:underline"
				>
					<ArrowLeft class="h-4 w-4" aria-hidden="true" />
					{m.event_back_to_chat()}
				</Button>
			{:else}
				<a
					href="/"
					class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[#ccccd4] transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					<ArrowLeft class="size-4 shrink-0" aria-hidden="true" />
					<span>{m.nav_home()}</span>
				</a>
			{/if}
			{@render metaChips()}
		</div>

		<div
			class={event.image_url
				? 'grid gap-8 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:items-start lg:gap-12 xl:grid-cols-[minmax(0,29rem)_minmax(0,1fr)] xl:gap-14'
				: 'max-w-3xl'}
		>
			{#if event.image_url}
				<div class="lg:sticky lg:top-8">
					<EventArtwork
						eventId={event.id}
						sizes="(min-width: 1280px) 464px, (min-width: 1024px) 400px, calc(100vw - 32px)"
						imageUrl={resolveSiteUrl(event.image_url)}
						imageWidth={event.image_width}
						imageHeight={event.image_height}
						aspectRatio="4 / 5"
						blurFill
						alt={event.name}
						loading="eager"
						fetchpriority="high"
						class="w-full rounded-none! bg-[#1d1d23]!"
					/>
				</div>
			{/if}

			<section class="min-w-0" aria-labelledby="event-title">
				<p class="text-sm font-medium tabular-nums text-[#d0ff36] sm:text-base">
					{#if event.time_tba}
						{dateStr}{' · '}
						{#if event.doors_at}
							<time datetime={event.doors_at}>{formatDoorsTime(event.doors_at, event.starts_at)}</time>
						{:else}
							{m.concierge_time_tba()}
						{/if}
					{:else}
						{formatEventTime(event.starts_at, event.ends_at)}
						{#if event.doors_at}
							<span class="text-[#ccccd4]">{' · '}<time datetime={event.doors_at}>{formatDoorsTime(event.doors_at, event.starts_at)}</time></span>
						{/if}
					{/if}
				</p>

				<h1
					id="event-title"
					class="mt-2 font-display text-3xl leading-[1.06] font-semibold tracking-tight text-balance text-[#f6f6f7] sm:text-4xl lg:text-5xl"
				>
					{event.name}
				</h1>

				{#if hasFacts}
					<dl class="mt-6 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
						{#if hasVenueInfo}
							<div class="min-w-0">
								<dt class="text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase">
									{m.event_venue_label()}
								</dt>
								<dd class="mt-1 min-w-0 text-sm sm:text-base">
									{#if event.location_hidden}
										<span class="text-[#d5d5db]">{m.event_location_hidden()}</span>
									{:else}
										<span class="block font-medium text-[#f6f6f7]">
											{event.venue_name || event.venue_neighborhood}
										</span>
										{#if distinctVenueAddress || mapUrl || venueInstagramUrl}
											<span class="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-[#ccccd4]">
												{#if distinctVenueAddress}
													<span>{distinctVenueAddress}</span>
												{/if}
												{#if distinctVenueAddress && mapUrl}
													<span aria-hidden="true" class="text-[#6b6b75]">·</span>
												{/if}
												{#if mapUrl}
													<button
														type="button"
														onclick={() => openMapsUrl(mapUrl)}
														aria-label={m.event_open_maps()}
														class="inline-flex min-h-11 -my-2.5 items-center gap-0.5 font-medium text-[#d0ff36] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
													>
														<span>{m.event_maps()}</span>
														<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
													</button>
												{/if}
												{#if venueInstagramUrl && venueInstagramHandle}
													{#if distinctVenueAddress || mapUrl}
														<span aria-hidden="true" class="text-[#6b6b75]">·</span>
													{/if}
													<a
														href={venueInstagramUrl}
														target="_blank"
														rel="noopener noreferrer"
														aria-label={locale === 'es'
															? `Instagram de ${event.venue_name || 'el lugar'}: @${venueInstagramHandle}`
															: `${event.venue_name || 'Venue'} on Instagram: @${venueInstagramHandle}`}
														class="inline-flex min-h-11 -my-2.5 items-center gap-0.5 font-medium text-[#d0ff36] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
													>
														<span>@{venueInstagramHandle}</span>
														<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
														<span class="sr-only">
															{locale === 'es' ? ' (se abre en una pestaña nueva)' : ' (opens in a new tab)'}
														</span>
													</a>
												{/if}
											</span>
										{/if}
									{/if}
								</dd>
							</div>
						{/if}

						{#if hasKnownPrice}
							<div class="min-w-0">
								<dt class="text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase">
									{m.event_price_label()}
								</dt>
								<dd class="mt-1 text-base font-semibold text-[#f6f6f7] sm:text-lg">
									{priceDisplay}
								</dd>
							</div>
						{/if}

						{#if event.organizer_name}
							<div class="flex items-start gap-2.5 text-sm text-[#ccccd4] sm:col-span-2">
								<UsersRound class="mt-0.5 size-4 shrink-0 text-[#8f8f9b]" aria-hidden="true" />
								<dd>{m.event_organized_by({ name: event.organizer_name })}</dd>
							</div>
						{/if}

						{#if performerNames}
							<div class="flex items-start gap-2.5 text-sm text-[#ccccd4] sm:col-span-2">
								<Mic2 class="mt-0.5 size-4 shrink-0 text-[#8f8f9b]" aria-hidden="true" />
								<dd>{m.event_with_performers({ names: performerNames })}</dd>
							</div>
						{/if}
					</dl>
				{/if}

				{#if followUp?.ended}
					<div class="mt-6">
						{@render agendaLink(followUp)}
					</div>
				{/if}

				<div class="mt-6 flex flex-wrap items-center gap-2.5">
					<Button
						type="button"
						size="lg"
						disabled={!externalEventUrl}
						onclick={handleExternalLink}
						class="min-h-11 rounded-full border border-[#171a0c] bg-[#d0ff36] px-6 text-sm font-semibold text-[#171a0c] hover:bg-[#bde62f] focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring"
					>
						<span>{sourceCtaLabel}</span>
						<ExternalLink class="size-4 shrink-0" aria-hidden="true" />
					</Button>

					{#if !isChatOverlay}
						<button
							type="button"
							onclick={handleAskAboutEvent}
							aria-label={m.home_ask_event({ name: event.name })}
							class="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#d0ff36]/60 bg-[#29320c] px-5 text-sm font-semibold text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#354110] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
						>
							<MessageCircle class="size-4 shrink-0" aria-hidden="true" />
							<span>{m.home_ask()}</span>
						</button>
					{/if}

					<SaveEventButton
						{responseId}
						eventId={event.id}
						eventName={event.name}
						source="event_detail"
						showLabel
						className="h-11 w-auto rounded-full border border-[#3b3b42] bg-transparent px-5 text-sm font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
					/>

					<Button
						type="button"
						variant="ghost"
						onclick={handleShare}
						aria-label={copied ? m.event_copied() : m.event_share()}
						class="h-11 rounded-full border border-[#3b3b42] bg-transparent px-5 text-sm font-medium text-[#f6f6f7] hover:border-[#d0ff36] hover:bg-[#19191d] hover:text-[#d0ff36]"
					>
						{#if copied}
							<Check class="size-4 shrink-0 text-[#d0ff36]" aria-hidden="true" />
						{:else}
							<Share2 class="size-4 shrink-0" aria-hidden="true" />
						{/if}
						<span>{copied ? m.event_copied() : m.event_share()}</span>
					</Button>
				</div>

				{#if hasDescription && !followUp?.ended}
					<div class="mt-7">
						{@render descriptionBody()}
					</div>
				{/if}

				{#if background && !followUp?.ended}
					<div class={hasDescription ? 'mt-9' : 'mt-7'}>
						<EventBackgroundCard {background} eventName={event.name} {locale} />
					</div>
				{/if}

				{#if !isChatOverlay && !followUp?.ended}
					<ReportEventIssue eventId={event.id} {locale} />
				{/if}
			</section>
		</div>

		{#if followUp?.ended && relatedAgenda?.cards.length}
			{@render relatedEvents(relatedAgenda)}
		{/if}

		{#if (hasDescription || background) && followUp?.ended}
			<div class="mt-12 max-w-4xl space-y-9">
				{#if hasDescription}
					{@render descriptionBody()}
				{/if}
				{#if background}
					<EventBackgroundCard {background} eventName={event.name} {locale} />
				{/if}
			</div>
		{/if}

		{#if !followUp?.ended && relatedAgenda?.cards.length}
			{@render relatedEvents(relatedAgenda)}
		{/if}
	</div>
</div>
