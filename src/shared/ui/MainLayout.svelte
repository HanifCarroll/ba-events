<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		Menu,
		X,
		MessageSquare,
		MessageSquarePlus,
		Bookmark,
		Settings,
		LogIn,
		LogOut,
		Send,
		Camera,
		Home,
		Calendar,
		CalendarDays,
		CalendarRange,
		Ticket,
		MapPin
	} from 'lucide-svelte';
	import { Button } from '#shared/ui/button/index.ts';
	import BrandLogo from '#shared/ui/BrandLogo.svelte';
	import SkipLink from '#shared/ui/SkipLink.svelte';
	import { useAuthContext, getAuthState } from '#features/auth/hooks/auth-context.svelte.ts';
	import { signOut } from '#features/auth/api/auth.remote.ts';
	import { chatState } from '#features/chat/state/chat.svelte.ts';
	import { dateNavigation, discoveryAlternate, topicLinks } from '#features/discovery/lib/discovery-links.ts';
	import { discoveryLocale } from '#features/discovery/lib/discovery-locale.ts';
	import LanguageSwitcher from '#shared/ui/LanguageSwitcher.svelte';
	import FeedbackDialog from '#shared/ui/FeedbackDialog.svelte';
	import InstallApp from '#shared/ui/InstallApp.svelte';
	import { getLocale } from '#paraglide/runtime.js';
	import * as m from '#paraglide/messages.js';
	import { track } from '#shared/lib/analytics.ts';

	let {
		children,
		backgroundInert = false
	}: { children: import('svelte').Snippet; backgroundInert?: boolean } = $props();

	const auth = useAuthContext();
	const pathname = $derived(page.url.pathname);
	const isLanding = $derived(pathname === '/');
	const isChatRoute = $derived(pathname === '/chat' || pathname.startsWith('/chat/'));
	const fixedLanguage = $derived(discoveryLocale(pathname));
	const navLocale = $derived<'es' | 'en'>(fixedLanguage ?? (getLocale() === 'en' ? 'en' : 'es'));
	const alternate = $derived(discoveryAlternate(pathname));
	const agendaLinks = $derived(dateNavigation(navLocale).links);

	let menuOpen = $state(false);
	let isSigningOut = $state(false);
	let feedbackOpen = $state(false);

	type MessageFn = (inputs?: Record<string, never>, options?: { locale?: 'es' | 'en' }) => string;
	const t = (fn: MessageFn) => fn({}, { locale: navLocale });

	const agendaIcons: Record<string, typeof Calendar> = {
		'/agenda/hoy': Calendar,
		'/en/things-to-do-today': Calendar,
		'/agenda/fin-de-semana': CalendarDays,
		'/en/things-to-do-this-weekend': CalendarDays,
		'/agenda/esta-semana': CalendarRange,
		'/en/this-week': CalendarRange,
		'/agenda/gratis': Ticket,
		'/en/free-events-this-week': Ticket,
		'/agenda/barrios': MapPin,
		'/en/neighborhoods': MapPin
	};

	function isAgendaActive(href: string) {
		if (href === '/') return pathname === '/';
		if (href === '/agenda/barrios') {
			return pathname === '/agenda/barrios' || pathname.startsWith('/agenda/barrio/');
		}
		if (href === '/en/neighborhoods') {
			return (
				pathname === '/en/neighborhoods' ||
				pathname === '/en/palermo' ||
				pathname === '/en/recoleta' ||
				pathname === '/en/san-telmo'
			);
		}
		return pathname === href || pathname.startsWith(`${href}/`);
	}

	function closeMenu() {
		menuOpen = false;
	}

	function handleFeedback() {
		feedbackOpen = true;
		menuOpen = false;
	}

	function openTelegram() {
		track('telegram:link_clicked', { source: 'nav' });
		menuOpen = false;
	}

	async function handleChatAction() {
		if (isChatRoute) chatState.startNewChat();
		menuOpen = false;
		await goto('/chat');
	}

	async function handleSignOut() {
		isSigningOut = true;
		try {
			await signOut();
			// Clear the shared auth state so the navigation updates immediately.
			const state = getAuthState();
			state.user = null;
			state.profile = null;
			menuOpen = false;
			await goto('/');
		} catch (err) {
			console.error('Sign out error:', err);
		} finally {
			isSigningOut = false;
		}
	}
</script>

<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape' && menuOpen) menuOpen = false;
	}}
/>

{#snippet languageControl(extraClass = '')}
	{#if !fixedLanguage}
		<LanguageSwitcher
			class={`rounded-full border border-[#3b3b42] bg-[#19191d] px-3 text-xs font-semibold text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36] ${extraClass}`}
		/>
	{:else if alternate}
		<a
			data-sveltekit-reload
			lang={alternate.language}
			href={alternate.href}
			aria-label={alternate.label}
			onclick={closeMenu}
			class={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#3b3b42] bg-[#19191d] px-3 text-xs font-semibold text-[#d5d5db] transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36] ${extraClass}`}
		>
			{alternate.language.toUpperCase()}
		</a>
	{/if}
{/snippet}

{#snippet drawerBody()}
	{@const userMenu = [
		{ href: '/saved', label: t(m.nav_saved), icon: Bookmark },
		{ href: '/profile', label: t(m.nav_settings), icon: Settings }
	]}
	<div class="flex flex-col gap-5">
		<button
			type="button"
			onclick={handleChatAction}
			class="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-[#d0ff36]/60 bg-[#29320c] px-4 text-sm font-semibold text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#354110] lg:hidden"
		>
			{#if isChatRoute}
				<MessageSquarePlus class="size-4 shrink-0" aria-hidden="true" />
				<span>{t(m.nav_new_chat)}</span>
			{:else}
				<MessageSquare class="size-4 shrink-0" aria-hidden="true" />
				<span>{t(m.nav_ask_chat)}</span>
			{/if}
		</button>

		<section class="space-y-1.5">
			<p class="px-3 text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase lg:hidden">
				{t(m.nav_section_agenda)}
			</p>
			<div class="flex flex-col gap-0.5">
				<a
					href="/"
					aria-current={isAgendaActive('/') ? 'page' : undefined}
					onclick={closeMenu}
					class={[
						'flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors',
						isAgendaActive('/')
							? 'bg-[#29320c] text-[#d0ff36]'
							: 'text-[#d5d5db] hover:bg-[#19191d] hover:text-white'
					]}
				>
					<Home class="size-4 shrink-0" aria-hidden="true" />
					<span>{t(m.nav_home)}</span>
				</a>
				{#each agendaLinks as item (item.href)}
					{@const Icon = agendaIcons[item.href] ?? Calendar}
					{@const active = isAgendaActive(item.href)}
					<a
						href={item.href}
						aria-current={active ? 'page' : undefined}
						onclick={closeMenu}
						class={[
							'flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors lg:hidden',
							active
								? 'bg-[#29320c] text-[#d0ff36]'
								: 'text-[#d5d5db] hover:bg-[#19191d] hover:text-white'
						]}
					>
						<Icon class="size-4 shrink-0" aria-hidden="true" />
						<span>{item.label}</span>
					</a>
				{/each}
			</div>

			{#if navLocale === 'es'}
				<div class="flex flex-wrap gap-1.5 px-1 pt-1.5">
					{#each topicLinks as topic (topic.href)}
						{@const active = isAgendaActive(topic.href)}
						<a
							href={topic.href}
							aria-current={active ? 'page' : undefined}
							onclick={closeMenu}
							class={[
								'inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-medium transition-colors',
								active
									? 'border-[#d0ff36] bg-[#29320c] text-[#d0ff36]'
									: 'border-[#2f2f36] bg-[#16161a] text-[#ccccd4] hover:border-[#d0ff36] hover:text-[#d0ff36]'
							]}
						>
							{topic.label}
						</a>
					{/each}
				</div>
			{/if}
		</section>

		{#if auth.user}
			<section class="space-y-0.5 border-t border-[#26262c] pt-3">
				{#each userMenu as item (item.href)}
					{@const active = isAgendaActive(item.href)}
					<a
						href={item.href}
						aria-current={active ? 'page' : undefined}
						onclick={closeMenu}
						class={[
							'flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors',
							active
								? 'bg-[#29320c] text-[#d0ff36]'
								: 'text-[#d5d5db] hover:bg-[#19191d] hover:text-white'
						]}
					>
						<item.icon class="size-4 shrink-0" aria-hidden="true" />
						<span>{item.label}</span>
					</a>
				{/each}
			</section>
		{/if}

		<section class="space-y-2 border-t border-[#26262c] pt-3">
			<p class="px-1 text-[11px] font-semibold tracking-wider text-[#8f8f9b] uppercase">
				{t(m.nav_section_follow)}
			</p>
			<div class="grid grid-cols-2 gap-2">
				<a
					href="https://www.instagram.com/baeventos.app/"
					target="_blank"
					rel="noopener noreferrer"
					onclick={closeMenu}
					class="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#2f2f36] bg-[#16161a] px-3 text-sm font-medium text-[#d5d5db] transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36]"
				>
					<Camera class="size-4 shrink-0" aria-hidden="true" />
					<span>{t(m.nav_instagram)}</span>
					<span class="sr-only">{t(m.telegram_external_link)}</span>
				</a>
				<a
					href="https://t.me/BAEventosBot?start=app"
					target="_blank"
					rel="noopener noreferrer"
					onclick={openTelegram}
					class="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#2f2f36] bg-[#16161a] px-3 text-sm font-medium text-[#d5d5db] transition-colors hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36]"
				>
					<Send class="size-4 shrink-0" aria-hidden="true" />
					<span>{t(m.nav_telegram)}</span>
					<span class="sr-only">{t(m.telegram_external_link)}</span>
				</a>
			</div>
			<InstallApp
				locale={navLocale}
				onActivate={closeMenu}
				class="h-auto min-h-11 w-full justify-center gap-2 rounded-lg border border-[#2f2f36] bg-[#16161a] px-3 py-2 text-sm font-medium text-[#d5d5db] hover:border-[#d0ff36] hover:bg-[#1f2217] hover:text-[#d0ff36]"
			/>
		</section>
	</div>
{/snippet}

{#snippet drawerFooter()}
	<div class="space-y-3 border-t border-[#26262c] pt-3">
		<div class="flex flex-wrap items-center gap-x-3 text-xs text-[#a5a5b2]">
			<a
				href={navLocale === 'en' ? '/en/about' : '/que-es-ba-eventos'}
				onclick={closeMenu}
				class="inline-flex min-h-11 items-center hover:text-white"
			>
				{t(m.nav_about)}
			</a>
			<button
				type="button"
				onclick={handleFeedback}
				class="inline-flex min-h-11 items-center hover:text-white"
			>
				{t(m.nav_feedback)}
			</button>
			<a
				href="/privacy"
				onclick={closeMenu}
				class="inline-flex min-h-11 items-center hover:text-white"
			>
				{t(m.nav_privacy)}
			</a>
		</div>

		<div class="flex items-center justify-between gap-2 border-t border-[#26262c] pt-3">
			{#if auth.user}
				<div class="min-w-0 flex-1">
					<p class="truncate text-xs font-medium text-[#eeeeef]">
						{auth.profile?.display_name || auth.user.email?.split('@')[0]}
					</p>
					<button
						type="button"
						onclick={handleSignOut}
						disabled={isSigningOut}
						class="inline-flex min-h-11 items-center gap-2 text-sm text-[#b4b4c0] hover:text-destructive disabled:opacity-50"
					>
						<LogOut class="size-4 shrink-0" aria-hidden="true" />
						<span>{isSigningOut ? t(m.auth_signing_out) : t(m.auth_sign_out)}</span>
					</button>
				</div>
			{:else}
				<a
					href="/login"
					onclick={closeMenu}
					class="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-[#eeeeef] hover:bg-[#19191d] hover:text-[#d0ff36]"
				>
					<LogIn class="size-4 shrink-0" aria-hidden="true" />
					<span>{t(m.nav_sign_in)}</span>
				</a>
			{/if}

			<div class="lg:hidden">
				{@render languageControl()}
			</div>
		</div>
	</div>
{/snippet}

<div
	class="relative flex h-full flex-col overflow-hidden"
	inert={backgroundInert ? true : undefined}
	data-sveltekit-reload={fixedLanguage ? '' : undefined}
>
	<SkipLink />

	{#if !isLanding}
		<!-- Unified top header (mobile & desktop) -->
		<header class="z-30 h-16 shrink-0 border-b border-[#26262c] bg-[#101012]">
			<div class="mx-auto flex h-full w-full max-w-[90rem] items-center justify-between gap-3 px-4 sm:px-8 lg:px-8 xl:px-12">
				<a href="/" class="flex min-h-11 shrink-0 items-center gap-2 transition-opacity hover:opacity-80">
					<BrandLogo />
				</a>

				<nav
					class="hidden min-w-0 items-center gap-0.5 lg:flex xl:gap-1.5"
					aria-label={t(m.landing_nav_label)}
				>
					{#each agendaLinks as item (item.href)}
						{@const active = isAgendaActive(item.href)}
						<a
							href={item.href}
							aria-current={active ? 'page' : undefined}
							class={[
								'inline-flex min-h-11 items-center rounded-lg px-2.5 text-sm font-medium whitespace-nowrap transition-colors xl:px-3',
								active
									? 'bg-[#29320c] text-[#d0ff36]'
									: 'text-[#d5d5db] hover:bg-[#19191d] hover:text-white'
							]}
						>
							{item.label}
						</a>
					{/each}
				</nav>

				<div class="flex shrink-0 items-center gap-1.5 lg:gap-2">
					<!-- Mobile 1-tap Chat shortcut -->
					{#if !isChatRoute}
						<a
							href="/chat"
							class="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3b3b42] bg-[#19191d] px-3 text-xs font-semibold text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#29320c] lg:hidden"
						>
							<MessageSquare class="size-3.5 shrink-0" aria-hidden="true" />
							<span>{t(m.nav_chat_short)}</span>
						</a>
					{/if}

					<!-- Desktop Chat CTA -->
					<button
						type="button"
						onclick={handleChatAction}
						class="hidden min-h-11 items-center justify-center gap-2 rounded-full border border-[#d0ff36]/60 bg-[#29320c] px-4 text-sm font-semibold whitespace-nowrap text-[#d0ff36] transition-colors hover:border-[#d0ff36] hover:bg-[#354110] lg:inline-flex"
					>
						{#if isChatRoute}
							<MessageSquarePlus class="size-4 shrink-0" aria-hidden="true" />
							<span>{t(m.nav_new_chat)}</span>
						{:else}
							<MessageSquare class="size-4 shrink-0" aria-hidden="true" />
							<span>{t(m.nav_ask_chat)}</span>
						{/if}
					</button>

					<!-- Desktop Language toggle -->
					<div class="hidden lg:flex">
						{@render languageControl()}
					</div>

					<!-- Desktop Sign in / Saved shortcut -->
					{#if auth.user}
						<a
							href="/saved"
							aria-current={isAgendaActive('/saved') ? 'page' : undefined}
							class={[
								'hidden min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap transition-colors lg:inline-flex',
								isAgendaActive('/saved')
									? 'bg-[#29320c] text-[#d0ff36]'
									: 'text-[#f6f6f7] hover:bg-[#19191d] hover:text-[#d0ff36]'
							]}
						>
							<Bookmark class="size-4 shrink-0" aria-hidden="true" />
							<span class="hidden xl:inline">{t(m.nav_saved)}</span>
							<span class="xl:hidden">{t(m.nav_account)}</span>
						</a>
					{:else}
						<a
							href="/login"
							class="hidden min-h-11 items-center rounded-lg px-2.5 text-sm font-medium whitespace-nowrap text-[#f6f6f7] transition-colors hover:bg-[#19191d] hover:text-[#d0ff36] lg:inline-flex"
						>
							{t(m.nav_sign_in)}
						</a>
					{/if}

					<!-- Menu drawer trigger (mobile full-width drawer; desktop utility/account panel) -->
					<Button
						variant="ghost"
						size="icon"
						onclick={() => (menuOpen = !menuOpen)}
						aria-label={menuOpen ? t(m.nav_close_menu) : t(m.nav_open_menu)}
						aria-expanded={menuOpen}
						aria-controls="app-nav-drawer"
						class="size-11 shrink-0 text-[#ccccd4] hover:bg-[#19191d] hover:text-[#d0ff36]"
					>
						{#if menuOpen}<X class="size-5" />{:else}<Menu class="size-5" />{/if}
					</Button>
				</div>
			</div>
		</header>

		<!-- Navigation drawer — slides down over content without pushing it -->
		<div
			id="app-nav-drawer"
			inert={!menuOpen ? true : undefined}
			aria-hidden={!menuOpen ? 'true' : undefined}
			class="absolute inset-x-0 top-16 z-40 grid transition-[grid-template-rows] duration-200 ease-in-out lg:inset-x-auto lg:right-8 lg:w-80 xl:right-12 {menuOpen
				? 'grid-rows-[1fr]'
				: 'grid-rows-[0fr]'}"
		>
			<div class="overflow-hidden shadow-2xl shadow-black/60 lg:rounded-b-2xl">
				<nav
					class="max-h-[calc(100dvh-4rem)] space-y-4 overflow-y-auto overscroll-contain border-b border-[#2b2b32] bg-[#101012] px-4 py-4 lg:rounded-b-2xl lg:border lg:border-t-0"
					aria-label={t(m.nav_mobile_menu)}
				>
					{@render drawerBody()}
					{@render drawerFooter()}
				</nav>
			</div>
		</div>

		<!-- Menu backdrop — dims content, closes on tap/click -->
		{#if menuOpen}
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="fixed inset-0 z-20 bg-black/50"
				onclick={closeMenu}
			></div>
		{/if}
	{/if}

	<!-- Main content -->
	<main id="main-content" class="relative flex min-h-0 flex-1 flex-col">
		<div class="relative min-h-0 flex-1">
			{@render children()}
		</div>
	</main>

	{#if !isLanding}
		<!-- Feedback Dialog -->
		<FeedbackDialog open={feedbackOpen} onOpenChange={(o) => (feedbackOpen = o)} />
	{/if}
</div>
