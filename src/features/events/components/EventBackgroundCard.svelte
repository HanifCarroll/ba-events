<script lang="ts">
	import { ArrowUpRight, Pause, Play } from 'lucide-svelte';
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
	const pills = $derived(formatBackgroundMetadataPills(background, eventName, locale));
	const links = $derived(background.previewLinks);
	const hasMediaLinks = $derived(
		Boolean(links.youtubeTrailerUrl || links.bandcampUrl || links.appleMusicUrl)
	);

	let audioEl = $state<HTMLAudioElement | null>(null);
	let playing = $state(false);
	let currentTime = $state(0);
	let duration = $state(30);
	let audioError = $state(false);

	const attachAudio = (node: HTMLAudioElement) => {
		audioEl = node;
		return () => {
			node.pause();
			if (audioEl === node) audioEl = null;
		};
	};

	const formatClock = (seconds: number): string => {
		const clamped = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
		const mins = Math.floor(clamped / 60);
		const secs = clamped % 60;
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	};

	const progressPct = $derived(
		duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0
	);

	const toggleAudio = async () => {
		if (!audioEl || audioError) return;
		if (playing) {
			audioEl.pause();
			playing = false;
			return;
		}
		try {
			await audioEl.play();
			playing = true;
		} catch {
			playing = false;
		}
	};
</script>

{#if summary}
	<section
		aria-labelledby="event-background-heading"
		data-section="event-background"
		class="rounded-xl border border-[#3b3b42] bg-[#19191d] p-5 sm:p-6"
	>
		<h2
			id="event-background-heading"
			class="text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase"
		>
			{eyebrow}
		</h2>

		<p class="mt-2.5 max-w-[64ch] text-sm leading-[1.65] text-[#d5d5db] sm:text-[15px]">
			{summary}
		</p>

		{#if pills.length > 0}
			<ul class="mt-4 flex flex-wrap gap-2" aria-label={locale === 'es' ? 'Detalles' : 'Details'}>
				{#each pills as pill (pill)}
					<li class="inline-flex min-h-7 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium text-[#ccccd4]">
						{pill}
					</li>
				{/each}
			</ul>
		{/if}

		{#if links.audioPreviewUrl && !audioError}
			<div class="mt-4 flex items-center gap-3 rounded-lg border border-[#2d2d35] bg-[#1d1d23] px-3.5 py-2.5">
				<button
					type="button"
					onclick={toggleAudio}
					aria-label={playing
						? (locale === 'es' ? 'Pausar adelanto' : 'Pause preview')
						: (locale === 'es' ? 'Escuchar adelanto' : 'Listen to preview')}
					class="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[#d0ff36] text-[#171a0c] transition-colors hover:bg-[#bde62f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
				>
					{#if playing}
						<Pause class="size-3.5 fill-current" aria-hidden="true" />
					{:else}
						<Play class="size-3.5 translate-x-[1px] fill-current" aria-hidden="true" />
					{/if}
				</button>

				<div class="min-w-0 flex-1">
					<div class="flex items-center justify-between gap-2 text-xs">
						<span class="truncate font-medium text-[#f6f6f7]">
							{locale === 'es' ? 'Escuchar adelanto' : 'Listen to preview'}
						</span>
						<span class="shrink-0 font-mono text-[11px] text-[#8f8f9b] tabular-nums">
							{formatClock(currentTime)} / {formatClock(duration)}
						</span>
					</div>
					<div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#2d2d35]">
						<div
							class="h-full rounded-full bg-[#d0ff36] transition-[width] duration-150"
							style={`width: ${progressPct}%`}
						></div>
					</div>
				</div>

				<audio
					{@attach attachAudio}
					src={links.audioPreviewUrl}
					preload="none"
					onloadedmetadata={() => {
						if (audioEl?.duration && Number.isFinite(audioEl.duration)) {
							duration = audioEl.duration;
						}
					}}
					ontimeupdate={() => {
						if (audioEl) currentTime = audioEl.currentTime;
					}}
					onended={() => {
						playing = false;
						currentTime = 0;
					}}
					onerror={() => {
						playing = false;
						audioError = true;
					}}
				></audio>
			</div>
		{/if}

		{#if hasMediaLinks}
			<div class="mt-4 flex flex-wrap items-center gap-2">
				{#if links.youtubeTrailerUrl}
					<a
						href={links.youtubeTrailerUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#3b3b42] bg-[#1d1d23] px-3.5 text-xs font-medium text-[#f6f6f7] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<Play class="size-3 fill-current" aria-hidden="true" />
						<span>{locale === 'es' ? 'Ver tráiler en YouTube' : 'Watch trailer on YouTube'}</span>
					</a>
				{/if}
				{#if links.bandcampUrl}
					<a
						href={links.bandcampUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#3b3b42] bg-[#1d1d23] px-3 text-xs font-medium text-[#ccccd4] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<span>Bandcamp</span>
						<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
					</a>
				{/if}
				{#if links.appleMusicUrl}
					<a
						href={links.appleMusicUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#3b3b42] bg-[#1d1d23] px-3 text-xs font-medium text-[#ccccd4] transition-colors hover:border-[#d0ff36] hover:text-[#d0ff36] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<span>Apple Music</span>
						<ArrowUpRight class="size-3.5 shrink-0" aria-hidden="true" />
					</a>
				{/if}
			</div>
		{/if}

		{#if background.sources.length > 0}
			<p class="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-[#3b3b42]/70 pt-3 text-xs text-[#8f8f9b]">
				<span>{locale === 'es' ? 'Fuentes:' : 'Sources:'}</span>
				{#each background.sources as src, idx (src.url)}
					{#if idx > 0}<span aria-hidden="true">·</span>{/if}
					<a
						href={src.url}
						target="_blank"
						rel="noopener noreferrer"
						class="underline-offset-4 transition-colors hover:text-[#ccccd4] hover:underline"
					>
						{src.domain}
					</a>
				{/each}
			</p>
		{/if}
	</section>
{/if}
