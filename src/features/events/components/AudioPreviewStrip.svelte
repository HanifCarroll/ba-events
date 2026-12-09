<script lang="ts">
	import { Pause, Play } from 'lucide-svelte';

	let {
		url,
		locale
	}: {
		url: string;
		locale: 'es' | 'en';
	} = $props();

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
			return;
		}
		try {
			await audioEl.play();
		} catch {
			playing = false;
		}
	};
</script>

<div class="mt-4 flex items-center gap-3 rounded-lg border border-[#2d2d35] bg-[#1d1d23] px-3.5 py-2.5">
	<button
		type="button"
		disabled={audioError}
		onclick={toggleAudio}
		aria-label={audioError
			? (locale === 'es' ? 'Adelanto no disponible' : 'Preview unavailable')
			: playing
				? (locale === 'es' ? 'Pausar adelanto' : 'Pause preview')
				: (locale === 'es' ? 'Escuchar adelanto' : 'Listen to preview')}
		class="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[#d0ff36] text-[#171a0c] transition-colors hover:bg-[#bde62f] disabled:cursor-not-allowed disabled:bg-[#2d2d35] disabled:text-[#8f8f9b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
	>
		{#if playing}
			<Pause class="size-3.5 fill-current" aria-hidden="true" />
		{:else}
			<Play class="size-3.5 translate-x-[1px] fill-current" aria-hidden="true" />
		{/if}
	</button>

	<div class="min-w-0 flex-1">
		<div class="flex items-center justify-between gap-2 text-xs">
			<span class="truncate font-medium text-[#f6f6f7]" aria-live="polite">
				{#if audioError}
					{locale === 'es' ? 'Adelanto no disponible' : 'Preview unavailable'}
				{:else}
					{locale === 'es' ? 'Escuchar adelanto' : 'Listen to preview'}
				{/if}
			</span>
			<span class="shrink-0 font-mono text-[11px] text-[#8f8f9b] tabular-nums">
				{formatClock(currentTime)} / {formatClock(duration)}
			</span>
		</div>
		<div
			role="progressbar"
			aria-label={locale === 'es' ? 'Progreso del adelanto' : 'Preview progress'}
			aria-valuemin={0}
			aria-valuemax={Math.round(duration)}
			aria-valuenow={Math.round(currentTime)}
			class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#2d2d35]"
		>
			<div
				class="h-full rounded-full bg-[#d0ff36] transition-[width] duration-150"
				style={`width: ${progressPct}%`}
			></div>
		</div>
	</div>

	<audio
		{@attach attachAudio}
		src={url}
		preload="none"
		onplay={() => {
			playing = true;
		}}
		onpause={() => {
			playing = false;
		}}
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
