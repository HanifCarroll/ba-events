<script lang="ts">
	import { ChevronDown, Search, X } from 'lucide-svelte'
	import { EVENT_KIND_LABELS, type EventKind } from '#shared/lib/event-kind.ts'
	import { normalizeText } from '#shared/lib/utils/normalize-text.ts'
	import type { BarrioIndexData } from '../api/place-page.server.ts'
	import type { BarrioIndexEntry } from '../lib/place-pages.ts'
	import BarrioMiniMap from './BarrioMiniMap.svelte'
	import DiscoveryCta from './DiscoveryCta.svelte'
	import DiscoveryShell from './DiscoveryShell.svelte'

	let { data }: { data: BarrioIndexData } = $props()

	let query = $state('')
	let sortBy = $state<'alpha' | 'events'>('alpha')

	const normalizedQuery = $derived(normalizeText(query))

	function sortEntries(entries: readonly BarrioIndexEntry[], mode: 'alpha' | 'events') {
		if (mode === 'alpha') return entries
		return entries.toSorted(
			(a, b) => b.weeklyCount - a.weeklyCount || b.todayCount - a.todayCount || b.laterCount - a.laterCount || a.name.localeCompare(b.name, 'es'),
		)
	}

	const filteredBarrios = $derived(
		normalizedQuery
			? data.barrios.filter(entry => normalizeText(entry.name).includes(normalizedQuery))
			: data.barrios,
	)

	const matchedSlugs = $derived(
		normalizedQuery ? new Set(filteredBarrios.map(entry => entry.slug)) : null,
	)

	const weeklyBarrios = $derived(sortEntries(filteredBarrios.filter(entry => entry.weeklyCount > 0), sortBy))
	const laterBarrios = $derived(sortEntries(filteredBarrios.filter(entry => entry.weeklyCount === 0 && entry.laterCount > 0), sortBy))
	const quietBarrios = $derived(filteredBarrios.filter(entry => entry.totalCount === 0))

	const copy = $derived(data.lang === 'en'
		? {
				featuredHeading: 'Most active this week',
				searchLabel: 'Filter neighborhoods',
				searchPlaceholder: 'Filter neighborhoods…',
				clearSearch: 'Clear filter',
				sortLabel: 'Sort order',
				sortAlpha: 'A–Z',
				sortEvents: 'Most events',
				weeklyHeading: 'This week by neighborhood',
				laterHeading: 'Coming up later',
				quietToggle: (n: number) => `See the other ${n} Buenos Aires neighborhoods (with nearby suggestions)`,
				quietFilteredHeading: 'No events this week · see nearby',
				quietBadge: 'Nearby events',
				noMatches: 'No neighborhood matches that search.',
				resetFilter: 'Show all 48 neighborhoods',
				ctaHeading: 'Looking for a specific neighborhood, day, or vibe?',
				ctaSubtitle: 'Ask the chat in English or follow our daily and weekend picks.',
				eventCount: (n: number) => `${n} ${n === 1 ? 'event' : 'events'}`,
				todayBadge: (n: number) => `${n} today`,
				venueCount: (n: number) => `${n} ${n === 1 ? 'venue' : 'venues'}`,
				upcomingCount: (n: number) => `${n} upcoming`,
				nextDate: (date: string) => `Next: ${date}`,
				kindLabel: (kind: EventKind) => EVENT_KIND_LABELS[kind].en,
				pageBadge: (englishPage: boolean) => englishPage ? 'EN' : 'ES',
			}
		: {
				featuredHeading: 'Más actividad esta semana',
				searchLabel: 'Buscar barrio',
				searchPlaceholder: 'Buscar barrio…',
				clearSearch: 'Limpiar búsqueda',
				sortLabel: 'Orden',
				sortAlpha: 'A–Z',
				sortEvents: 'Más eventos',
				weeklyHeading: 'Esta semana por barrio',
				laterHeading: 'Próximamente',
				quietToggle: (n: number) => `Ver los otros ${n} barrios de CABA (con sugerencias cercanas)`,
				quietFilteredHeading: 'Sin eventos esta semana · ver cercanos',
				quietBadge: 'Ver cercanos',
				noMatches: 'No encontramos un barrio con ese nombre.',
				resetFilter: 'Ver los 48 barrios',
				ctaHeading: '¿Buscás otro barrio, día o plan?',
				ctaSubtitle: 'Preguntale al chat por zona o seguí la selección diaria y del finde.',
				eventCount: (n: number) => `${n} ${n === 1 ? 'evento' : 'eventos'}`,
				todayBadge: (n: number) => `${n} hoy`,
				venueCount: (n: number) => `${n} ${n === 1 ? 'lugar' : 'lugares'}`,
				upcomingCount: (n: number) => `${n} ${n === 1 ? 'próximo' : 'próximos'}`,
				nextDate: (date: string) => `Próximo: ${date}`,
				kindLabel: (kind: EventKind) => EVENT_KIND_LABELS[kind].es,
				pageBadge: (_englishPage: boolean) => null,
			})
</script>

{#snippet barrioCard(entry: BarrioIndexEntry)}
	{@const badge = copy.pageBadge(entry.englishPage)}
	<a
		href={entry.href}
		data-barrio-card={entry.slug}
		class="group flex min-h-11 flex-col justify-between gap-2 rounded-xl border border-[#3b3b42] bg-[#19191d] p-4 transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217]"
	>
		<div class="flex items-start justify-between gap-2">
			<h3 class="text-base font-semibold text-[#f6f6f7] group-hover:text-[#d0ff36]">{entry.name}</h3>
			<div class="flex shrink-0 items-center gap-1.5">
				{#if entry.todayCount > 0}
					<span class="rounded-full bg-[#29320c] px-2 py-0.5 text-xs font-semibold text-[#d0ff36]">
						{copy.todayBadge(entry.todayCount)}
					</span>
				{/if}
				{#if badge}
					<span class="rounded-full border border-[#3b3b42] px-1.5 py-0.5 text-[11px] font-medium text-[#b4b4c0]">{badge}</span>
				{/if}
			</div>
		</div>
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#ccccd4]">
			<span class="font-medium text-[#eeeeef]">{copy.eventCount(entry.weeklyCount)}</span>
			{#if entry.venueCount > 0}
				<span aria-hidden="true">·</span>
				<span>{copy.venueCount(entry.venueCount)}</span>
			{/if}
			{#if entry.topKinds.length > 0}
				<span aria-hidden="true">·</span>
				<span class="text-[#a5a5b2]">{entry.topKinds.map(copy.kindLabel).join(' · ')}</span>
			{/if}
		</div>
	</a>
{/snippet}

<DiscoveryShell {data} agenda>
	<div class="mx-auto max-w-[90rem] space-y-8 px-4 pb-10 sm:px-8 lg:px-12">
		<p class="max-w-prose leading-relaxed text-[#d5d5db]">{data.intro}</p>

		<div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,400px)] lg:items-start">
			{#if data.featured.length > 0}
				<section aria-labelledby="featured-barrios-heading" class="space-y-3">
					<h2 id="featured-barrios-heading" class="text-xl font-semibold text-[#f6f6f7]">{copy.featuredHeading}</h2>
					<div class="grid gap-3 sm:grid-cols-2">
						{#each data.featured as entry (entry.slug)}
							{@render barrioCard(entry)}
						{/each}
					</div>
				</section>
			{:else}
				<section class="rounded-2xl border border-[#3b3b42] bg-[#19191d] p-5 text-sm text-[#d5d5db]">
					<p>{data.intro}</p>
				</section>
			{/if}

			<BarrioMiniMap barrios={data.barrios} lang={data.lang} {matchedSlugs} />
		</div>

		<section aria-label={copy.searchLabel} class="flex flex-col gap-3 border-t border-[#2b2b32] pt-6 sm:flex-row sm:items-center sm:justify-between">
			<div class="relative w-full sm:max-w-sm">
				<label for="barrio-filter-input" class="sr-only">{copy.searchLabel}</label>
				<Search class="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#9a9aa6]" aria-hidden="true" />
				<input
					id="barrio-filter-input"
					type="search"
					bind:value={query}
					placeholder={copy.searchPlaceholder}
					autocomplete="off"
					class="min-h-11 w-full rounded-full border border-[#3b3b42] bg-[#19191d] py-2 pr-10 pl-10 text-sm text-[#eeeeef] placeholder:text-[#8f8f9b] focus:border-[#d0ff36] focus:outline-none"
				/>
				{#if query}
					<button
						type="button"
						onclick={() => { query = '' }}
						aria-label={copy.clearSearch}
						class="absolute top-1/2 right-1 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-[#b4b4c0] hover:bg-[#2a2a32] hover:text-white"
					>
						<X class="size-4" aria-hidden="true" />
					</button>
				{/if}
			</div>

			<div role="group" aria-label={copy.sortLabel} class="inline-flex self-start rounded-full border border-[#3b3b42] bg-[#19191d] p-1">
				<button
					type="button"
					aria-pressed={sortBy === 'alpha'}
					onclick={() => { sortBy = 'alpha' }}
					class={[
						'inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold transition-colors',
						sortBy === 'alpha' ? 'bg-[#d0ff36] text-[#171a0c]' : 'text-[#ccccd4] hover:text-white',
					]}
				>{copy.sortAlpha}</button>
				<button
					type="button"
					aria-pressed={sortBy === 'events'}
					onclick={() => { sortBy = 'events' }}
					class={[
						'inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold transition-colors',
						sortBy === 'events' ? 'bg-[#d0ff36] text-[#171a0c]' : 'text-[#ccccd4] hover:text-white',
					]}
				>{copy.sortEvents}</button>
			</div>
		</section>

		{#if filteredBarrios.length === 0}
			<div class="rounded-2xl border border-[#3b3b42] bg-[#19191d] p-6 text-center">
				<p class="text-sm text-[#d5d5db]">{copy.noMatches}</p>
				<button
					type="button"
					onclick={() => { query = '' }}
					class="mt-3 inline-flex min-h-11 items-center rounded-full border border-[#d0ff36] px-4 text-sm font-medium text-[#d0ff36] hover:bg-[#29320c]"
				>{copy.resetFilter}</button>
			</div>
		{:else}
			{#if weeklyBarrios.length > 0}
				<section data-section="barrios-weekly" aria-labelledby="weekly-barrios-heading" class="space-y-4">
					<h2 id="weekly-barrios-heading" class="text-xl font-semibold text-[#f6f6f7]">{copy.weeklyHeading}</h2>
					<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						{#each weeklyBarrios as entry (entry.slug)}
							{@render barrioCard(entry)}
						{/each}
					</div>
				</section>
			{/if}

			{#if laterBarrios.length > 0}
				<section data-section="barrios-later" aria-labelledby="later-barrios-heading" class="space-y-4">
					<h2 id="later-barrios-heading" class="text-xl font-semibold text-[#f6f6f7]">{copy.laterHeading}</h2>
					<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						{#each laterBarrios as entry (entry.slug)}
							<a
								href={entry.href}
								data-barrio-card={entry.slug}
								class="group flex min-h-11 flex-col justify-between gap-1.5 rounded-xl border border-[#2f2f36] bg-[#16161a] p-4 transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217]"
							>
								<div class="flex items-start justify-between gap-2">
									<h3 class="text-base font-medium text-[#eeeeef] group-hover:text-[#d0ff36]">{entry.name}</h3>
									{#if copy.pageBadge(entry.englishPage)}
										<span class="rounded-full border border-[#3b3b42] px-1.5 py-0.5 text-[11px] font-medium text-[#b4b4c0]">{copy.pageBadge(entry.englishPage)}</span>
									{/if}
								</div>
								<p class="text-xs text-[#b4b4c0]">
									{copy.upcomingCount(entry.laterCount)}{entry.nextDateLabel ? ` · ${copy.nextDate(entry.nextDateLabel)}` : ''}
								</p>
							</a>
						{/each}
					</div>
				</section>
			{/if}

			{#if quietBarrios.length > 0}
				{#if normalizedQuery}
					<section data-section="barrios-quiet" aria-labelledby="quiet-barrios-heading" class="space-y-4">
						<h2 id="quiet-barrios-heading" class="text-lg font-semibold text-[#ccccd4]">{copy.quietFilteredHeading}</h2>
						<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
							{#each quietBarrios as entry (entry.slug)}
								<a
									href={entry.href}
									data-barrio-card={entry.slug}
									class="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-[#2b2b32] bg-[#141418] px-4 py-3 text-sm text-[#ccccd4] transition-colors hover:border-[#d0ff36] hover:text-white"
								>
									<span class="font-medium text-[#eeeeef]">{entry.name}</span>
									<span class="text-xs text-[#9a9aa6]">{copy.quietBadge}</span>
								</a>
							{/each}
						</div>
					</section>
				{:else}
					<details data-section="barrios-quiet" class="group rounded-2xl border border-[#2b2b32] bg-[#141418] p-4">
						<summary class="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-[#ccccd4] hover:text-white">
							<span>{copy.quietToggle(quietBarrios.length)}</span>
							<ChevronDown class="size-4 shrink-0 text-[#9a9aa6] transition-transform group-open:rotate-180" aria-hidden="true" />
						</summary>
						<ul class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
							{#each quietBarrios as entry (entry.slug)}
								<li>
									<a
										href={entry.href}
										data-barrio-card={entry.slug}
										class="inline-flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-[#28282f] px-3 text-sm text-[#ccccd4] hover:border-[#d0ff36] hover:text-white"
									>
										<span>{entry.name}</span>
										<span class="text-xs text-[#8f8f9b]">{copy.quietBadge}</span>
									</a>
								</li>
							{/each}
						</ul>
					</details>
				{/if}
			{/if}
		{/if}
	</div>

	<DiscoveryCta lang={data.lang} heading={copy.ctaHeading} subtitle={copy.ctaSubtitle} />
</DiscoveryShell>
