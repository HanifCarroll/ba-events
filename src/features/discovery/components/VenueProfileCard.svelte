<script lang="ts">
	import {
		formatVenueProfileChips,
		type PublicVenueProfile
	} from '#features/discovery/lib/venue-profile-card.ts';

	let {
		profile,
		lang
	}: {
		profile: PublicVenueProfile;
		lang: 'es' | 'en';
	} = $props();

	const componentId = $props.id();
	const headingId = `${componentId}-heading`;

	const summary = $derived(
		lang === 'en'
			? (profile.summaryEn ?? profile.summaryEs ?? '')
			: (profile.summaryEs ?? profile.summaryEn ?? '')
	);
	const summaryLang = $derived(
		lang === 'en' && !profile.summaryEn && profile.summaryEs
			? 'es'
			: lang === 'es' && !profile.summaryEs && profile.summaryEn
				? 'en'
				: undefined
	);
	const chips = $derived(formatVenueProfileChips(profile, lang));
	const newTabHint = $derived(
		lang === 'es' ? ' (se abre en una pestaña nueva)' : ' (opens in a new tab)'
	);
</script>

{#if summary}
	<section
		aria-labelledby={headingId}
		data-section="venue-profile"
		class="mx-auto mb-8 max-w-[90rem] px-4 sm:px-8 lg:px-12"
	>
		<div class="max-w-4xl rounded-xl border border-[#3b3b42] bg-[#19191d] p-5 sm:p-6">
			<h2
				id={headingId}
				class="text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase"
			>
				{lang === 'es' ? 'Sobre el lugar' : 'About the venue'}
			</h2>

			<p
				lang={summaryLang}
				class="mt-2.5 max-w-[68ch] text-sm leading-[1.65] text-[#d5d5db] sm:text-[15px]"
			>
				{summary}
			</p>

			{#if chips.length > 0}
				<ul class="mt-4 flex flex-wrap gap-2" aria-label={lang === 'es' ? 'Características' : 'Features'}>
					{#each chips as chip (chip)}
						<li class="inline-flex min-h-7 items-center rounded-sm border border-[#2d2d35] bg-[#1d1d23] px-2.5 text-xs font-medium text-[#ccccd4]">
							{chip}
						</li>
					{/each}
				</ul>
			{/if}

			{#if profile.sources.length > 0}
				<p class="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[#3b3b42]/70 pt-3 text-xs text-[#8f8f9b]">
					<span>{lang === 'es' ? 'Fuentes:' : 'Sources:'}</span>
					{#each profile.sources as src, idx (src.url)}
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
		</div>
	</section>
{/if}
