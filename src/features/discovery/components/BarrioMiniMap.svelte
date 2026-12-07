<script lang="ts">
	import type { Neighborhood } from '#shared/lib/types.ts'
	import { BARRIO_MAP_LABELS, BARRIO_MAP_PATHS, BARRIO_MAP_VIEWBOX } from '../lib/barrio-map-paths.ts'
	import type { BarrioIndexEntry } from '../lib/place-pages.ts'

	let { barrios, lang, matchedSlugs = null }: {
		barrios: readonly BarrioIndexEntry[]
		lang: 'es' | 'en'
		matchedSlugs?: ReadonlySet<string> | null
	} = $props()

	let activeSlug = $state<string | null>(null)

	const maxWeekly = $derived(Math.max(1, ...barrios.map(b => b.weeklyCount)))
	const bySlug = $derived(new Map(barrios.map(b => [b.slug, b])))
	const activeBarrio = $derived(activeSlug ? bySlug.get(activeSlug) ?? null : null)
	const labelSet = new Set<Neighborhood>(BARRIO_MAP_LABELS)

	const copy = $derived(lang === 'en'
		? {
				title: 'Buenos Aires map',
				ariaLabel: 'Interactive map of Buenos Aires neighborhoods',
				prompt: 'Hover or tap a neighborhood on the map',
				legendQuiet: 'No listings',
				legendLater: 'Later',
				legendActive: 'More this week',
				openLabel: 'Open',
			}
		: {
				title: 'Mapa de CABA',
				ariaLabel: 'Mapa interactivo de los barrios de Buenos Aires',
				prompt: 'Pasá el cursor o tocá un barrio en el mapa',
				legendQuiet: 'Sin fechas',
				legendLater: 'Próximo',
				legendActive: 'Más esta semana',
				openLabel: 'Ver',
			})

	function fillFor(entry: BarrioIndexEntry, isActive: boolean, dimmed: boolean): string {
		if (isActive) return '#d0ff36'
		if (dimmed) return '#151518'
		if (entry.weeklyCount > 0) {
			const ratio = entry.weeklyCount / maxWeekly
			if (entry.weeklyCount >= 12 || ratio >= 0.65) return '#97bd26'
			if (entry.weeklyCount >= 4 || ratio >= 0.25) return '#485c16'
			return '#263010'
		}
		if (entry.laterCount > 0) return '#22242c'
		return '#18181c'
	}

	function strokeFor(entry: BarrioIndexEntry, isActive: boolean, dimmed: boolean): string {
		if (isActive) return '#ffffff'
		if (dimmed) return '#232329'
		if (entry.weeklyCount > 0) return '#3a471a'
		if (entry.laterCount > 0) return '#4a4a55'
		return '#2e2e35'
	}

	function labelFill(entry: BarrioIndexEntry, isActive: boolean, dimmed: boolean): string {
		if (isActive) return '#101012'
		if (dimmed) return '#5c5c66'
		if (entry.weeklyCount >= 12 || entry.weeklyCount / maxWeekly >= 0.65) return '#101012'
		if (entry.weeklyCount > 0) return '#eeeeef'
		return '#9a9aa6'
	}

	function describeCounts(entry: BarrioIndexEntry): string {
		if (lang === 'en') {
			if (entry.weeklyCount > 0) {
				const week = `${entry.weeklyCount} ${entry.weeklyCount === 1 ? 'event' : 'events'} this week`
				return entry.todayCount > 0 ? `${week} · ${entry.todayCount} today` : week
			}
			if (entry.laterCount > 0) {
				return `${entry.laterCount} upcoming${entry.nextDateLabel ? ` · next ${entry.nextDateLabel}` : ''}`
			}
			return 'No events this week · see nearby'
		}
		if (entry.weeklyCount > 0) {
			const week = `${entry.weeklyCount} ${entry.weeklyCount === 1 ? 'evento' : 'eventos'} esta semana`
			return entry.todayCount > 0 ? `${week} · ${entry.todayCount} hoy` : week
		}
		if (entry.laterCount > 0) {
			return `${entry.laterCount} ${entry.laterCount === 1 ? 'próximo' : 'próximos'}${entry.nextDateLabel ? ` · próximo ${entry.nextDateLabel}` : ''}`
		}
		return 'Sin eventos esta semana · ver cercanos'
	}

	function ariaTitle(entry: BarrioIndexEntry): string {
		return `${entry.name}: ${describeCounts(entry)}`
	}
</script>

<aside data-section="barrio-minimap" class="rounded-2xl border border-[#3b3b42] bg-[#19191d] p-4">
	<div class="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
		<h2 class="text-sm font-semibold text-[#f6f6f7]">{copy.title}</h2>
		<div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#b4b4c0]" aria-hidden="true">
			<span class="inline-flex items-center gap-1 whitespace-nowrap">
				<span class="inline-block size-2.5 shrink-0 rounded-xs border border-[#2e2e35] bg-[#18181c]"></span>
				{copy.legendQuiet}
			</span>
			<span class="inline-flex items-center gap-1 whitespace-nowrap">
				<span class="inline-block size-2.5 shrink-0 rounded-xs border border-[#4a4a55] bg-[#22242c]"></span>
				{copy.legendLater}
			</span>
			<span class="inline-flex items-center gap-1 whitespace-nowrap">
				<span class="inline-block size-2.5 shrink-0 rounded-xs bg-[#97bd26]"></span>
				{copy.legendActive}
			</span>
		</div>
	</div>

	<div class="relative mx-auto max-w-[360px]">
		<svg
			viewBox={BARRIO_MAP_VIEWBOX}
			role="img"
			aria-label={copy.ariaLabel}
			class="h-auto w-full select-none"
		>
			{#each barrios as barrio (barrio.slug)}
				{@const shape = BARRIO_MAP_PATHS[barrio.name]}
				{@const isActive = activeSlug === barrio.slug}
				{@const dimmed = matchedSlugs !== null && !matchedSlugs.has(barrio.slug)}
				<a
					href={barrio.href}
					data-barrio-slug={barrio.slug}
					aria-label={ariaTitle(barrio)}
					onmouseenter={() => { activeSlug = barrio.slug }}
					onmouseleave={() => { if (activeSlug === barrio.slug) activeSlug = null }}
					onfocus={() => { activeSlug = barrio.slug }}
					onblur={() => { if (activeSlug === barrio.slug) activeSlug = null }}
					class="focus:outline-none"
				>
					<path
						d={shape.d}
						fill={fillFor(barrio, isActive, dimmed)}
						fill-rule="evenodd"
						stroke={strokeFor(barrio, isActive, dimmed)}
						stroke-width={isActive ? 2 : 1}
						stroke-linejoin="round"
						class="transition-colors duration-150"
					>
						<title>{ariaTitle(barrio)}</title>
					</path>
				</a>
			{/each}

			{#each barrios as barrio (barrio.slug)}
				{@const shape = BARRIO_MAP_PATHS[barrio.name]}
				{@const isActive = activeSlug === barrio.slug}
				{@const dimmed = matchedSlugs !== null && !matchedSlugs.has(barrio.slug)}
				{#if isActive || (labelSet.has(barrio.name) && (!matchedSlugs || matchedSlugs.has(barrio.slug)))}
					<text
						x={shape.x}
						y={shape.y}
						text-anchor="middle"
						dominant-baseline="central"
						fill={labelFill(barrio, isActive, dimmed)}
						font-size={isActive ? 14 : 11}
						font-weight={isActive ? '700' : '500'}
						class="pointer-events-none"
					>{barrio.name}</text>
				{/if}
			{/each}
		</svg>
	</div>

	<div class="mt-2 flex min-h-11 items-center justify-between gap-3 rounded-xl border border-[#2d2d34] bg-[#121215] px-3 py-2 text-xs" aria-live="polite">
		{#if activeBarrio}
			<div class="min-w-0">
				<p class="truncate font-semibold text-[#f6f6f7]">{activeBarrio.name}</p>
				<p class="truncate text-[#ccccd4]">{describeCounts(activeBarrio)}</p>
			</div>
			<a href={activeBarrio.href} class="shrink-0 font-semibold text-[#d0ff36] underline underline-offset-4">{copy.openLabel}</a>
		{:else}
			<p class="text-[#a5a5b2]">{copy.prompt}</p>
		{/if}
	</div>
</aside>
