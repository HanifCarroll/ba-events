<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		Menu,
		X,
		MessageSquarePlus,
		Bookmark,
		Settings,
		LogOut,
		MessageCircle,
		Send
	} from 'lucide-svelte';
	import { Button } from '#shared/ui/button/index.ts';
	import BrandLogo from '#shared/ui/BrandLogo.svelte';
	import SkipLink from '#shared/ui/SkipLink.svelte';
	import { useAuthContext, getAuthState } from '#features/auth/hooks/auth-context.svelte.ts';
	import { signOut } from '#features/auth/api/auth.remote.ts';
	import { chatState } from '#features/chat/state/chat.svelte.ts';
	import { discoveryLocale } from '#features/discovery/lib/discovery-locale.ts';
	import LanguageSwitcher from '#shared/ui/LanguageSwitcher.svelte';
	import FeedbackDialog from '#shared/ui/FeedbackDialog.svelte';
	import InstallApp from '#shared/ui/InstallApp.svelte';
	import * as m from '#paraglide/messages.js';
	import { track } from '#shared/lib/analytics.ts';

	interface NavItem {
		to?: string;
		label: string;
		icon: typeof MessageSquarePlus;
		action?: () => void;
		requiresAuth?: boolean;
		adminOnly?: boolean;
		exact?: boolean;
	}

	let {
		children,
		backgroundInert = false
	}: { children: import('svelte').Snippet; backgroundInert?: boolean } = $props();

	const auth = useAuthContext();
	const isLanding = $derived(page.url.pathname === '/');
	const fixedLanguage = $derived(discoveryLocale(page.url.pathname));
	let mobileMenuOpen = $state(false);
	let isSigningOut = $state(false);
	let feedbackOpen = $state(false);

	function handleFeedback() {
		feedbackOpen = true;
		mobileMenuOpen = false;
	}

	function openTelegram(source: 'sidebar' | 'mobile') {
		track('telegram:link_clicked', { source });
		if (source === 'mobile') mobileMenuOpen = false;
	}

	async function handleNewChat() {
		chatState.startNewChat();
		mobileMenuOpen = false;
		await goto('/chat');
	}

	async function handleSignOut() {
		isSigningOut = true;
		try {
			await signOut();
			// Clear the shared auth state so the sidebar updates immediately.
			const state = getAuthState();
			state.user = null;
			state.profile = null;
			await goto('/');
		} catch (err) {
			console.error('Sign out error:', err);
		} finally {
			isSigningOut = false;
		}
	}

	function isActive(to: string, exact?: boolean) {
		if (exact || to === '/') {
			return page.url.pathname === to;
		}
		return page.url.pathname.startsWith(to);
	}

	const mainNavItems: NavItem[] = [
		{ label: m.nav_new_chat(), icon: MessageSquarePlus, action: handleNewChat },
		{ to: '/saved', label: m.nav_saved(), icon: Bookmark, requiresAuth: true },
		{ to: '/profile', label: m.nav_settings(), icon: Settings, requiresAuth: true },
		{ label: m.nav_feedback(), icon: MessageCircle, action: handleFeedback }
	];

	const filteredMainNavItems = $derived(
		mainNavItems.filter((item) => {
			if (item.requiresAuth && !auth.user) return false;
			return true;
		})
	);
</script>

{#snippet navItem(item: NavItem, showLabel: boolean)}
	{@const active = item.to ? isActive(item.to, item.exact) : false}
	{#if item.action && !item.to}
		<button onclick={item.action} class="w-full text-left">
			<div
				class="group flex items-center gap-3 rounded-lg transition-colors duration-200 cursor-pointer min-h-11 {showLabel
					? 'px-3.5 py-2.5'
					: 'p-3 justify-center'} {active
					? 'bg-primary/[0.07] text-primary'
					: 'text-foreground/75 hover:text-foreground hover:bg-muted'}"
			>
				<item.icon class="h-5 w-5 shrink-0 {active ? 'text-primary' : ''}" />
				{#if showLabel}<span class="font-medium truncate">{item.label}</span>{/if}
			</div>
		</button>
	{:else}
		<a
			href={item.to ?? ''}
			onclick={() => {
				item.action?.();
				mobileMenuOpen = false;
			}}
		>
			<div
				class="group flex items-center gap-3 rounded-lg transition-colors duration-200 cursor-pointer min-h-11 {showLabel
					? 'px-3.5 py-2.5'
					: 'p-3 justify-center'} {active
					? 'bg-primary/[0.07] text-primary'
					: 'text-foreground/75 hover:text-foreground hover:bg-muted'}"
			>
				<item.icon class="h-5 w-5 shrink-0 {active ? 'text-primary' : ''}" />
				{#if showLabel}<span class="font-medium truncate">{item.label}</span>{/if}
			</div>
		</a>
	{/if}
{/snippet}

<div
	class="relative h-full flex flex-col lg:flex-row overflow-hidden"
	inert={backgroundInert ? true : undefined}
	data-sveltekit-reload={fixedLanguage ? '' : undefined}
>
	<SkipLink />

	{#if !isLanding}
	<!-- Mobile header -->
	<header
		class="lg:hidden h-16 border-b bg-background flex items-center justify-between gap-3 px-4 shrink-0 z-30"
	>
		<a href="/" class="flex min-h-10 items-center gap-2 hover:opacity-80 transition-opacity">
			<BrandLogo />
		</a>
		<Button
			variant="ghost"
			size="icon"
			onclick={() => (mobileMenuOpen = !mobileMenuOpen)}
			aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
			aria-expanded={mobileMenuOpen}
			class="size-11 text-muted-foreground hover:text-primary hover:bg-primary/10 shrink-0"
		>
			{#if mobileMenuOpen}<X class="h-5 w-5" />{:else}<Menu class="h-5 w-5" />{/if}
		</Button>
	</header>

	<!-- Mobile menu — slides down OVER the content (does not push it) -->
	<div
		class="lg:hidden absolute inset-x-0 top-16 z-40 grid transition-[grid-template-rows] duration-300 ease-in-out {mobileMenuOpen
			? 'grid-rows-[1fr]'
			: 'grid-rows-[0fr]'}"
	>
		<div class="overflow-hidden shadow-lg shadow-black/10">
			<nav class="border-b bg-background px-4 py-3 flex flex-col gap-1" aria-label="Mobile menu">
				{#each filteredMainNavItems as item (item.label)}
					{@render navItem(item, true)}
				{/each}
				<InstallApp class="w-full justify-start gap-3 px-4 text-muted-foreground hover:text-foreground" />
				<a
					href="https://t.me/BAEventosBot?start=app"
					target="_blank"
					rel="noopener noreferrer"
					onclick={() => openTelegram('mobile')}
					class="flex min-h-11 items-center gap-3 rounded-lg px-3.5 py-2.5 text-muted-foreground hover:bg-muted hover:text-foreground"
				>
					<Send class="h-5 w-5 shrink-0" aria-hidden="true" />
					<span>{m.telegram_open_bot()}</span>
					<span class="sr-only">{m.telegram_external_link()}</span>
				</a>
				<div class="my-2 h-px bg-border"></div>
				{#if !fixedLanguage}<LanguageSwitcher />{/if}
				<a
					href="/privacy"
					onclick={() => (mobileMenuOpen = false)}
					class="flex min-h-11 items-center px-4 text-sm text-muted-foreground hover:text-foreground"
				>
					{m.nav_privacy()}
				</a>
				{#if auth.user}
					<div class="space-y-2">
						<div class="px-3 py-2">
							<p class="text-xs text-muted-foreground uppercase tracking-wider">
								{m.auth_signed_in_as()}
							</p>
							<p class="text-sm text-foreground truncate">
								{auth.profile?.display_name || auth.user.email?.split('@')[0]}
							</p>
						</div>
						<Button
							variant="ghost"
							onclick={handleSignOut}
							disabled={isSigningOut}
							class="w-full justify-start gap-3 px-4 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
						>
							<LogOut class="h-5 w-5" />
							<span>{isSigningOut ? m.auth_signing_out() : m.auth_sign_out()}</span>
						</Button>
					</div>
				{:else}
					<Button
						variant="ghost"
						href="/login"
						onclick={() => (mobileMenuOpen = false)}
						class="min-h-11 w-full justify-start px-4 text-foreground hover:bg-muted hover:text-foreground"
					>
						{m.nav_sign_in()}
					</Button>
				{/if}
			</nav>
		</div>
	</div>

	<!-- Mobile menu backdrop — dims content, closes on tap -->
	{#if mobileMenuOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="lg:hidden fixed inset-0 z-20 bg-black/40"
			onclick={() => (mobileMenuOpen = false)}
		></div>
	{/if}

	<!-- Sidebar (desktop only) -->
	<aside class="hidden lg:flex flex-col shrink-0 h-full border-r bg-background lg:w-[238px]">
		<!-- Sidebar header -->
		<div class="h-20 flex items-center px-5 shrink-0">
			<a href="/" class="hover:opacity-80 transition-opacity">
				<BrandLogo />
			</a>
		</div>

		<!-- Navigation -->
		<nav class="flex-1 px-5 py-4 overflow-y-auto flex flex-col">
			<!-- Main navigation -->
			<div class="flex flex-col gap-1">
				{#each filteredMainNavItems as item (item.label)}
					{@render navItem(item, true)}
				{/each}
				<InstallApp class="w-full justify-start gap-3 px-4 text-muted-foreground hover:text-foreground" />
				<a
					href="https://t.me/BAEventosBot?start=app"
					target="_blank"
					rel="noopener noreferrer"
					onclick={() => openTelegram('sidebar')}
					class="flex min-h-11 items-center gap-3 rounded-lg px-3.5 py-2.5 text-muted-foreground hover:bg-muted hover:text-foreground"
				>
					<Send class="h-5 w-5 shrink-0" aria-hidden="true" />
					<span>{m.telegram_open_bot()}</span>
					<span class="sr-only">{m.telegram_external_link()}</span>
				</a>
			</div>

			<!-- Conversation history (signed-in) -->
			<!-- @migration TODO: render ConversationHistory here once U1 ports it. -->

			<!-- Spacer -->
			<div class="flex-1"></div>
		</nav>

		<!-- Language switcher -->
		<div class="px-5 pb-3 space-y-1">
			{#if !fixedLanguage}<LanguageSwitcher />{/if}
			<a
				href="/privacy"
				class="flex min-h-11 items-center px-4 text-sm text-muted-foreground hover:text-foreground"
			>
				{m.nav_privacy()}
			</a>
		</div>

		<div class="h-px bg-border mx-5"></div>

		<!-- User section -->
		<div class="p-5 pt-3">
			{#if auth.user}
				<div class="space-y-2">
					<div class="px-3 py-2">
						<p class="text-xs text-muted-foreground uppercase tracking-wider">
							{m.auth_signed_in_as()}
						</p>
						<p class="text-sm text-foreground truncate">
							{auth.profile?.display_name || auth.user.email?.split('@')[0]}
						</p>
					</div>
					<Button
						variant="ghost"
						onclick={handleSignOut}
						disabled={isSigningOut}
						class="w-full justify-start gap-3 px-4 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
					>
						<LogOut class="h-5 w-5" />
						<span>{isSigningOut ? m.auth_signing_out() : m.auth_sign_out()}</span>
					</Button>
				</div>
			{:else}
				<Button
					variant="ghost"
					href="/login"
					onclick={() => (mobileMenuOpen = false)}
					class="min-h-11 w-full justify-start px-4 text-foreground hover:bg-muted hover:text-foreground"
				>
					{m.nav_sign_in()}
				</Button>
			{/if}
		</div>
	</aside>

	{/if}

	<!-- Main content -->
	<main id="main-content" class="flex-1 min-h-0 relative flex flex-col">
		<div class="relative flex-1 min-h-0">
			{@render children()}
		</div>
	</main>

	{#if !isLanding}
		<!-- Feedback Dialog -->
		<FeedbackDialog open={feedbackOpen} onOpenChange={(o) => (feedbackOpen = o)} />
	{/if}
</div>
