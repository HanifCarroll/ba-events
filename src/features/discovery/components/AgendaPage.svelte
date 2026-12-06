<script lang="ts">
	import { Camera, MessageSquare, Send } from 'lucide-svelte'
	import { page } from '$app/state'
	import HomeAgenda from '#features/events/components/HomeAgenda.svelte'
	import { track } from '#shared/lib/analytics.ts'
	import type { AgendaPageData } from '../api/agenda-page.server.ts'
	import CopyText from './CopyText.svelte'
	import DiscoveryShell from './DiscoveryShell.svelte'

	let { data }: { data: AgendaPageData } = $props()
	const jsonLd = $derived(JSON.stringify(data.jsonLd).replaceAll('<', '\\u003c'))
	const cta = $derived(data.lang === 'en'
		? {
				heading: 'Looking for another neighborhood, day, or vibe?',
				subtitle: 'Ask the chat in English or follow our daily and weekend picks.',
				chat: 'Ask the chat',
				instagram: 'Daily & weekend picks on Instagram',
				telegram: 'Ask on Telegram',
				external: '(opens in a new tab)',
			}
		: {
				heading: '¿Buscás otro barrio, día o plan?',
				subtitle: 'Preguntale al chat o seguí la selección diaria y del finde.',
				chat: 'Preguntar en el chat',
				instagram: 'Selección diaria en Instagram',
				telegram: 'Preguntar en Telegram',
				external: '(se abre en una pestaña nueva)',
			})
</script>

<svelte:head>
	{@html '<script type="application/ld+json">' + jsonLd + '</' + 'script>'}
</svelte:head>

<DiscoveryShell {data} agenda={data.lang === 'en' || data.path.startsWith('/agenda/')}>
	<p class="mx-auto mb-6 max-w-[90rem] px-4 leading-relaxed sm:px-8 lg:px-12"><CopyText text={data.intro} /></p>
	{#if data.info.length}
		<dl class="mx-auto mb-6 grid max-w-[90rem] gap-2 px-4 sm:px-8 lg:px-12">
			{#each data.info as item (item.label)}
				<div class="flex flex-wrap gap-x-2">
					<dt class="font-semibold">{item.label}:</dt>
					<dd>{#if item.href}<a class="text-[#d0ff36] underline" href={item.href}>{item.value}</a>{:else}{item.value}{/if}</dd>
				</div>
			{/each}
		</dl>
	{/if}
	{#each data.sections as section, index (index)}
		{#if section.heading}<h2 class="mx-auto max-w-[90rem] px-4 pb-4 text-xl font-semibold sm:px-8 lg:px-12">{section.heading}</h2>{/if}
		<HomeAgenda listingOnly view={{ events: section.cards, empty: null, total: section.cards.length }}
			filter={null} url={page.url} day={data.day} />
	{/each}
	<section data-section="discovery-cta" aria-labelledby="discovery-cta-heading" class="mx-auto max-w-[90rem] px-4 pb-10 sm:px-8 lg:px-12">
		<div class="rounded-2xl border border-[#3b3b42] bg-[#19191d] p-5 sm:flex sm:items-center sm:justify-between sm:gap-6 sm:p-6">
			<div class="space-y-1">
				<h2 id="discovery-cta-heading" class="text-lg font-semibold text-[#f6f6f7]">{cta.heading}</h2>
				<p class="text-sm text-[#d5d5db]">{cta.subtitle}</p>
			</div>
			<div class="mt-4 flex flex-wrap items-center gap-3 sm:mt-0 sm:shrink-0">
				<a
					href="/chat"
					class="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#d0ff36] px-4 text-sm font-semibold text-[#171a0c] transition-colors hover:bg-[#bde62f]"
				>
					<MessageSquare class="size-4 shrink-0" aria-hidden="true" />
					<span>{cta.chat}</span>
				</a>
				<a
					href="https://www.instagram.com/baeventos.app/"
					target="_blank"
					rel="noopener noreferrer"
					class="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#3b3b42] px-4 text-sm font-medium text-[#d0ff36] hover:border-[#d0ff36] hover:bg-[#29320c]"
				>
					<Camera class="size-4 shrink-0" aria-hidden="true" />
					<span>{cta.instagram}</span>
					<span class="sr-only">{cta.external}</span>
				</a>
				<a
					href="https://t.me/BAEventosBot?start=website"
					target="_blank"
					rel="noopener noreferrer"
					onclick={() => track('telegram:link_clicked', { source: 'discovery' })}
					class="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#3b3b42] px-4 text-sm font-medium text-[#d0ff36] hover:border-[#d0ff36] hover:bg-[#29320c]"
				>
					<Send class="size-4 shrink-0" aria-hidden="true" />
					<span>{cta.telegram}</span>
					<span class="sr-only">{cta.external}</span>
				</a>
			</div>
		</div>
	</section>
	<section class="mx-auto max-w-[90rem] space-y-5 px-4 pb-10 sm:px-8 lg:px-12">
		{#each data.faq as item (item.question)}
			<div class="max-w-prose space-y-1">
				<h2 class="text-lg font-semibold">{item.question}</h2>
				<p><CopyText text={item.answer} /></p>
			</div>
		{/each}
	</section>
</DiscoveryShell>
