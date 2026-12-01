<script lang="ts">
	import '../app.css'
	import { untrack } from 'svelte'
	import { page } from '$app/state'
	import { browser, dev } from '$app/env'
	import { PUBLIC_POSTHOG_KEY, PUBLIC_POSTHOG_HOST } from '$app/env/public'
	import { initAuthContext, getAuthState } from '#features/auth/hooks/auth-context.svelte.ts'
	import { getLocale } from '#paraglide/runtime.js'
	import * as m from '#paraglide/messages.js'
	import { getSiteUrl } from '#shared/lib/utils/url.ts'
	import { discoveryLocale } from '#features/discovery/lib/discovery-locale.ts'
	import { parseHomeFilter } from '#features/events/lib/home-feed.ts'
	import { initializeGoogleAnalytics, isPostHogEnabled } from '#shared/lib/analytics.ts'
	import { redactReplayNetworkRequest } from '#shared/lib/replay-network.ts'
	import MainLayout from '#shared/ui/MainLayout.svelte'
	import EventPage from './events/[id]/+page.svelte'
	import Toaster from '#shared/ui/sonner/sonner.svelte'
	import type { LayoutProps } from './$types'
	import { initInstallPrompt } from '#shared/lib/pwa/install.svelte.ts'

	initInstallPrompt()

	let { children, data }: LayoutProps = $props()

	// One-time init: `data` only seeds the initial SSR session state; the
	// auth-context listener keeps it current afterwards.
	untrack(() => initAuthContext(data))

	// The legacy ChatProvider wrapped the whole tree at the root so ChatContainer
	// (and its descendants) could read/write shared conversation state across
	// route transitions. U1's chat.svelte.ts ports this as a module singleton
	// (`getChatState()` / `chatState`) — it self-initialises on first import and
	// needs no root wiring, so there is no init call here (see evidence).

	// ---------------------------------------------------------------------------
	// PostHog (legacy __root.tsx PostHogInit / PostHogIdentify)
	// ---------------------------------------------------------------------------

	// PostHog is loaded dynamically client-side only to avoid SSR issues.
	let posthogInstance: typeof import('posthog-js').default | null = null
	let posthogInitStarted = false

	// PostHogIdentify can't rely on being re-run by a remount (PostHogInit is a
	// non-wrapping sibling in the legacy), so it registers itself here and
	// PostHogInit notifies it once the client instance is ready.
	const posthogReadyCallbacks = new Set<() => void>()
	function notifyPosthogReady() {
		for (const callback of posthogReadyCallbacks) callback()
	}

	// Client-only init. The legacy PostHogInit rendered nothing on purpose so it
	// would NOT wrap children (a conditionally-mounted provider made React
	// unmount/remount the whole tree when the async import resolved, replaying
	// every entrance animation). In Svelte there is no provider remount, so a
	// plain $effect is the faithful equivalent — it never touches the render
	// tree. Runs once per app lifetime via the module-instance guard.
	$effect(() => {
		if (!browser || posthogInitStarted || !isPostHogEnabled()) return
		posthogInitStarted = true
		let cancelled = false

		import('posthog-js').then((posthogModule) => {
			if (cancelled) return
			const posthog = posthogModule.default

			if (PUBLIC_POSTHOG_KEY && !posthogInstance) {
				posthog.init(PUBLIC_POSTHOG_KEY, {
					api_host: PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
					defaults: '2025-05-24',
					// Capture the initial view and client path changes, not query or hash changes.
					capture_pageview: 'history_change',
					capture_pageleave: true,
					autocapture: { capture_copied_text: false },
					mask_all_text: true,
					mask_all_element_attributes: true,
					disable_capture_url_hashes: true,
					property_denylist: ['title', '$title', '$referrer', '$initial_referrer', '$session_referrer', '$session_entry_referrer'],
					save_referrer: false,
					mask_personal_data_properties: true,
					// Keep named masking aligned with auth/intake query parameters.
					custom_personal_data_properties: [
						'code', 'token', 'token_hash', 'access_token', 'refresh_token',
						'email', 'password', 'error_description', 'redirect', 'next',
						'callbackURL', 'redirect_uri', 'state', 'q', 'url',
					],
					respect_dnt: true,
					disable_surveys: true,
					session_recording: {
						maskAllInputs: false, maskInputOptions: { password: false },
						maskTextSelector: '', maskAllElementAttributes: false,
						recordHeaders: false, recordBody: false,
						maskCapturedNetworkRequestFn: redactReplayNetworkRequest,
					},
					loaded: (ph) => {
						// Expose globally for debugging.
						;(window as unknown as Record<string, unknown>).posthog = ph
						if (dev) {
							ph.opt_out_capturing()
						}
					}
				})
				posthogInstance = posthog
				notifyPosthogReady()
			}
		})

		return () => {
			cancelled = true
		}
	})

	$effect(() => {
		initializeGoogleAnalytics(page.url.href)
	})

	// Identify users when auth state changes (legacy PostHogIdentify). The saved
	// locale is applied server-side by the locale-sync handle, so no client
	// reload is needed. The deferred-identify registration mirrors the legacy
	// posthogReadyCallbacks semantics: if identify runs before the async import
	// resolves, notifyPosthogReady() re-runs it once the instance is ready.
	$effect(() => {
		const authState = getAuthState()
		const user = authState.user
		const isAdmin = authState.isAdmin

		const identify = () => {
			const posthogClient = posthogInstance
			if (!posthogClient) return

			if (user) {
				// Keep PostHog pseudonymous: account email stays in the identity store.
				posthogClient.identify(user.id, {
					locale: getLocale(),
					is_admin: isAdmin
				})
			} else if (posthogClient.get_property('$user_state') === 'identified') {
				// Reset on logout, not on every anonymous page load. The SDK reset also clears consent.
				const consent = posthogClient.get_explicit_consent_status()
				posthogClient.reset()
				if (consent === 'denied') posthogClient.opt_out_capturing()
				if (consent === 'granted') posthogClient.opt_in_capturing({ captureEventName: false })
			}
		}

		identify()
		posthogReadyCallbacks.add(identify)
		return () => {
			posthogReadyCallbacks.delete(identify)
		}
	})

	// ---------------------------------------------------------------------------
	// Head (legacy __root.tsx head())
	// ---------------------------------------------------------------------------
	type AppLocale = 'en' | 'es'

	// Locale-specific title & descriptions (voseo for es, plain for en).
	const SEO: Record<AppLocale, { title: string; description: string }> = {
		en: {
			title: 'BA Events - Discover Buenos Aires',
			description:
				"Discover events in Buenos Aires based on when, where, and what you're into. Culture, music, food, markets, and more."
		},
		es: {
			title: 'BA Eventos - Descubrí Buenos Aires',
			description:
				'Descubrí eventos en Buenos Aires según cuándo, dónde y qué te interesa. Cultura, música, gastronomía, mercados y más.'
		}
	}

	const isLandingPage = $derived(page.url.pathname === '/')
	const locale = getLocale() as AppLocale
	const seo = $derived(isLandingPage
		? { title: m.landing_meta_title(), description: m.landing_meta_description() }
		: SEO[locale])
	const siteUrl = getSiteUrl()
	const homeFilter = $derived(isLandingPage && parseHomeFilter((page.shallow?.url ?? page.url).searchParams.get('f')))
	const canonicalUrl = $derived(homeFilter ? `${siteUrl}/?f=${homeFilter}` : siteUrl)
	const ogImageUrl = `${siteUrl}/og-image-2026.jpg`
	const ogLocale = locale === 'es' ? 'es_AR' : 'en_US'
	const ogAlternateLocale = locale === 'es' ? 'en_US' : 'es_AR'
	const ogImageAlt =
		locale === 'es'
			? 'Un mercado, una función y un concierto al aire libre en Buenos Aires'
			: 'A market, a performance, and an outdoor concert in Buenos Aires'

	const webAppSchema = $derived(JSON.stringify({
		'@context': 'https://schema.org',
		'@type': 'WebApplication',
		name: 'BA Eventos',
		description: seo.description,
		url: siteUrl,
		applicationCategory: 'EntertainmentApplication',
		operatingSystem: 'Web',
		availableLanguage: ['es', 'en'],
		offers: {
			'@type': 'Offer',
			price: '0',
			priceCurrency: 'ARS'
		},
		author: {
			'@type': 'Organization',
			name: 'BA Eventos',
			url: siteUrl
		}
	}).replace(/</g, '\\u003c'))

	// Pages that should not have the main sidebar (auth pages only).
	const EXCLUDED_ROUTES = ['/login', '/auth/callback']
	const isExcludedPage = $derived(
		EXCLUDED_ROUTES.some((route) => page.url.pathname.startsWith(route))
	)
	const isEventPage = $derived(page.url.pathname.startsWith('/events/'))
	const isMcpPage = $derived(page.url.pathname === '/mcp')
	const pinnedLocale = $derived(discoveryLocale(page.url.pathname))
	const isDiscoveryPage = $derived(Boolean(pinnedLocale))
	$effect(() => { document.documentElement.lang = pinnedLocale ?? getLocale() })
	const eventId = $derived(page.url.searchParams.get('event'))
	const selectedEvent = $derived(
		page.state.selectedEvent ??
			(eventId
				? (page.data as { selectedEvent?: App.PageState['selectedEvent'] }).selectedEvent
				: undefined)
	)
	let eventOverlay = $state<HTMLDivElement | null>(null)

	$effect(() => {
		if (!selectedEvent) return
		requestAnimationFrame(() => eventOverlay?.focus())
	})
</script>

<svelte:head>
	<meta name="theme-color" content="#101012" />
	<link rel="manifest" href="/manifest.json?v=2" />

	{#if !isEventPage && !isMcpPage && !isDiscoveryPage}
		<title>{seo.title}</title>
		<meta name="description" content={seo.description} />

		<meta property="og:type" content="website" />
		<meta property="og:site_name" content="BA Eventos" />
		<meta property="og:title" content={seo.title} />
		<meta property="og:description" content={seo.description} />
		<meta property="og:image" content={ogImageUrl} />
		<meta property="og:image:type" content="image/jpeg" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:image:alt" content={ogImageAlt} />
		<meta property="og:url" content={canonicalUrl} />
		<meta property="og:locale" content={ogLocale} />
		<meta property="og:locale:alternate" content={ogAlternateLocale} />

		<meta name="twitter:card" content="summary_large_image" />
		<meta name="twitter:title" content={seo.title} />
		<meta name="twitter:description" content={seo.description} />
		<meta name="twitter:image" content={ogImageUrl} />
		<meta name="twitter:image:alt" content={ogImageAlt} />

		<link rel="canonical" href={canonicalUrl} />

		{@html '<script type="application/ld+json">' + webAppSchema + '<' + '/script>'}
	{/if}
</svelte:head>

{#if isExcludedPage}
	<div class="h-full">
		{@render children()}
	</div>
{:else}
	<div class="relative h-full">
		<MainLayout backgroundInert={!!selectedEvent}>
			{@render children()}
		</MainLayout>
		{#if selectedEvent}
			<div
				bind:this={eventOverlay}
				class="fixed inset-0 z-50 bg-background"
				role="dialog"
				aria-modal="true"
				tabindex="-1"
			>
				<EventPage
					data={selectedEvent}
					params={{ id: selectedEvent.event.id }}
					form={null}
					isChatOverlay
				/>
			</div>
		{/if}
	</div>
{/if}

<Toaster position="bottom-right" richColors />
