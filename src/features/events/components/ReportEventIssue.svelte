<script lang="ts">
	import { Flag, Check } from 'lucide-svelte';
	import * as m from '#paraglide/messages.js';

	type IssueType = 'canceled' | 'wrong_time' | 'wrong_venue' | 'sold_out' | 'other';

	let {
		eventId,
		locale
	}: {
		eventId: string;
		locale: 'es' | 'en';
	} = $props();

	let open = $state(false);
	let issueType = $state<IssueType>('canceled');
	let note = $state('');
	let website = $state('');
	let submitting = $state(false);
	let submitted = $state(false);
	let errorMessage = $state<string | null>(null);

	const options = $derived<{ id: IssueType; label: string }[]>([
		{ id: 'canceled', label: m.event_report_canceled() },
		{ id: 'wrong_time', label: m.event_report_wrong_time() },
		{ id: 'wrong_venue', label: m.event_report_wrong_venue() },
		{ id: 'sold_out', label: m.event_report_sold_out() },
		{ id: 'other', label: m.event_report_other() }
	]);

	async function submitReport(e: SubmitEvent) {
		e.preventDefault();
		if (submitting) return;
		submitting = true;
		errorMessage = null;
		try {
			const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/report`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					issueType,
					note: note.trim() || undefined,
					locale,
					website: website || undefined
				})
			});
			if (!res.ok) {
				errorMessage = m.event_report_error();
				return;
			}
			submitted = true;
			open = false;
			note = '';
		} catch {
			errorMessage = m.event_report_error();
		} finally {
			submitting = false;
		}
	}
</script>

<div data-section="report-event-issue" class="mt-6 border-t border-white/10 pt-5">
	{#if submitted}
		<p class="inline-flex min-h-11 items-center gap-2 text-xs text-[#d0ff36]" role="status">
			<Check class="h-3.5 w-3.5 shrink-0" />
			<span>{m.event_report_thanks()}</span>
		</p>
	{:else if !open}
		<button
			type="button"
			onclick={() => {
				open = true;
				errorMessage = null;
			}}
			class="inline-flex min-h-11 items-center gap-2 rounded-lg text-xs text-white/60 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d0ff36]"
		>
			<Flag class="h-3.5 w-3.5 shrink-0" />
			<span>{m.event_report_trigger()}</span>
		</button>
	{:else}
		<form
			onsubmit={submitReport}
			class="rounded-xl border border-[#3b3b42] bg-[#101012] p-4"
			aria-label={m.event_report_title()}
		>
			<p class="text-xs font-medium text-white">{m.event_report_title()}</p>

			<div class="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label={m.event_report_title()}>
				{#each options as option (option.id)}
					<button
						type="button"
						role="radio"
						aria-checked={issueType === option.id}
						onclick={() => {
							issueType = option.id;
						}}
						class="min-h-11 rounded-lg border px-3 text-xs transition-colors {issueType === option.id
							? 'border-[#d0ff36] bg-[#d0ff36]/12 text-[#d0ff36]'
							: 'border-[#3b3b42] text-white/75 hover:border-white/40 hover:text-white'}"
					>
						{option.label}
					</button>
				{/each}
			</div>

			<textarea
				bind:value={note}
				maxlength={300}
				rows={2}
				placeholder={m.event_report_note_placeholder()}
				aria-label={m.event_report_note_placeholder()}
				class="mt-3 w-full resize-none rounded-lg border border-[#3b3b42] bg-black/40 px-3 py-2 text-xs text-white placeholder:text-white/40 focus:border-[#d0ff36] focus:outline-none"
			></textarea>

			<input
				type="text"
				name="website"
				tabindex="-1"
				autocomplete="off"
				aria-hidden="true"
				class="sr-only"
				bind:value={website}
			/>

			{#if errorMessage}
				<p class="mt-2 text-xs text-red-400" role="alert">{errorMessage}</p>
			{/if}

			<div class="mt-3 flex flex-wrap items-center gap-2">
				<button
					type="submit"
					disabled={submitting}
					class="min-h-11 rounded-lg bg-[#d0ff36] px-4 text-xs font-semibold text-[#101012] transition-opacity hover:opacity-90 disabled:opacity-60"
				>
					{submitting ? m.event_report_sending() : m.event_report_submit()}
				</button>
				<button
					type="button"
					onclick={() => {
						open = false;
						errorMessage = null;
					}}
					class="min-h-11 rounded-lg border border-[#3b3b42] px-4 text-xs text-white/75 transition-colors hover:border-white/40 hover:text-white"
				>
					{m.event_report_cancel()}
				</button>
			</div>
		</form>
	{/if}
</div>
