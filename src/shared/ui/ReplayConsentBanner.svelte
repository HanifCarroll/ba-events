<script lang="ts">
	import { getLocale } from "#paraglide/runtime.js"

	interface Props {
		onAccept: () => void
		onDecline: () => void
	}

	let { onAccept, onDecline }: Props = $props()

	const isEs = $derived(getLocale() === "es")
</script>

<aside
	role="region"
	aria-label={isEs ? "Preferencias de grabación de sesión" : "Session recording preferences"}
	class="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-xl border border-white/12 bg-[#16161a]/95 px-4 py-3 text-sm text-white/90 shadow-lg backdrop-blur"
>
	<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
		<p class="leading-snug text-white/80">
			{#if isEs}
				Usamos analítica sin cookies para medir visitas. ¿Nos permitís activar cookies y grabaciones de sesión (con campos ocultos) para mejorar BA Eventos?
				<a href="/privacy" class="underline underline-offset-2 text-white">Privacidad</a>
			{:else}
				We use cookieless analytics to measure visits. May we enable cookies and masked session replays to help improve BA Eventos?
				<a href="/privacy" class="underline underline-offset-2 text-white">Privacy</a>
			{/if}
		</p>
		<div class="flex shrink-0 items-center gap-2">
			<button
				type="button"
				onclick={onDecline}
				class="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-white/80 transition hover:bg-white/10"
			>
				{isEs ? "Solo sin cookies" : "Cookieless only"}
			</button>
			<button
				type="button"
				onclick={onAccept}
				class="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
			>
				{isEs ? "Aceptar" : "Accept"}
			</button>
		</div>
	</div>
</aside>
