<script lang="ts">
	import { ArrowUpRight, Play } from 'lucide-svelte';
	import AudioPreviewStrip from '#features/events/components/AudioPreviewStrip.svelte';
	import {
		formatBackgroundMetadataPills,
		type PublicEventBackground
	} from '#features/events/lib/event-background-card.ts';

	let {
		background,
		eventName,
		locale
	}: {
		background: PublicEventBackground;
		eventName: string;
		locale: 'es' | 'en';
	} = $props();

	const componentId = $props.id();
	const headingId = `${componentId}-heading`;

	const EYEBROW_LABELS = {
		film: { es: 'Sobre la película', en: 'About the film' },
		theater: { es: 'Sobre la obra', en: 'About the show' },
		music: { es: 'Sobre el artista', en: 'About the artist' },
		exhibition: { es: 'Sobre la muestra', en: 'About the exhibition' },
		literature: { es: 'Sobre el libro', en: 'About the book' },
		other: { es: 'Sobre el evento', en: 'About the event' }
	} as const;

	const eyebrow = $derived(EYEBROW_LABELS[background.eyebrowKind][locale]);
	const summary = $derived(
		locale === 'en'
			? (background.contextEn ?? background.contextEs ?? '')
			: (background.contextEs ?? background.contextEn ?? '')
	);
	const summaryLang = $derived(
		locale === 'en' && !background.contextEn && background.contextEs
			? 'es'
			: locale === 'es' && !background.contextEs && background.contextEn
				? 'en'
				: undefined
	);
	const pills = $derived(formatBackgroundMetadataPills(background, eventName, locale));
	const links = $derived(background.previewLinks);
	const hasMediaLinks = $derived(
		Boolean(links.youtubeTrailerUrl || links.bandcampUrl || links.appleMusicUrl)
	);
	const hasContent = $derived(
		Boolean(summary || pills.length > 0 || hasMediaLinks || links.audioPreviewUrl)
	);
	const newTabHint = $derived(
		locale === 'es' ? ' (se abre en una pestaña nueva)' : ' (opens in a new tab)'
	);
</script>

{#if hasContent}
	<section
		aria-labelledby={headingId}
		data-section="event-background"
		class="max-w-[64ch]"
	>
		<h2
			id={headingId}
			class="text-[11px] font-semibold tracking-[0.12em] text-[#8f8f9b] uppercase"
		>
			{eyebrow}
		</h2>

		{#if summary}
			<p
				lang={summaryLang}
				class="mt-2.5 text-sm leading-[1.68] text-[#d5d5db] sm:text-[15px]"
			>
				{summary}
			</p>
		{/if}

		{#if pills.length > 0}
			<ul
				class="{summary ? 'mt-3.5' : 'mt-2.5'} flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9c9ca8]"
				aria-label={locale === 'es' ? 'Detalles' : 'Details'}
			>
				{#each pills as pill, idx (pill)}
					{#if idx > 0}
						<li aria-hidden="true" class="text-[#5e5e69] select-none">·</li>
					{/if}
					<li>{pill}</li>
				{/each}
			</ul>
		{/if}

		{#if links.audioPreviewUrl}
			{#key links.audioPreviewUrl}
				<AudioPreviewStrip url={links.audioPreviewUrl} {locale} />
			{/key}
		{/if}

		{#if hasMediaLinks}
			<div class="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1">
				{#if links.youtubeTrailerUrl}
					<a
						href={links.youtubeTrailerUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:text-[#bde62f] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<Play class="size-3.5 fill-current" aria-hidden="true" />
						<span>{locale === 'es' ? 'Ver tráiler en YouTube' : 'Watch trailer on YouTube'}</span>
						<span class="sr-only">{newTabHint}</span>
					</a>
				{/if}
				{#if links.bandcampUrl}
					<a
						href={links.bandcampUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:text-[#bde62f] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<span>Bandcamp</span>
						<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
						<span class="sr-only">{newTabHint}</span>
					</a>
				{/if}
				{#if links.appleMusicUrl}
					<a
						href={links.appleMusicUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-[#d0ff36] underline-offset-4 transition-colors hover:text-[#bde62f] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<span>Apple Music</span>
						<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
						<span class="sr-only">{newTabHint}</span>
					</a>
				{/if}
			</div>
		{/if}

		{#if background.sources.length > 0}
			<p class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8f8f9b]">
				<span>{locale === 'es' ? 'Fuentes:' : 'Sources:'}</span>
				{#each background.sources as src, idx (src.url)}
					{#if idx > 0}<span aria-hidden="true">·</span>{/if}
					<a
						href={src.url}
						target="_blank"
						rel="noopener noreferrer"
						class="underline-offset-4 transition-colors hover:text-[#ccccd4] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						{src.domain}
						<span class="sr-only">{newTabHint}</span>
					</a>
				{/each}
			</p>
		{/if}
	</section>
{/if}
