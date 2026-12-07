<script lang="ts">
	import BarrioIndexPage from '#features/discovery/components/BarrioIndexPage.svelte'
	import type { PageProps } from './$types'

	let { data }: PageProps = $props()
</script>

<BarrioIndexPage {data} />
