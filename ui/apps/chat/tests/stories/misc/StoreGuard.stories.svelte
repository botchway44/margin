<script lang="ts" module>
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { expect } from 'storybook/test';
	import { STORE_URL } from '#lib/services/remote-db.ts';

	// Test-only: proves a story that installs no fake store still cannot reach the person's chat store on :8124
	// (tests/client/helpers/store-redirect.ts wraps fetch for the ui project too; C-183)
	const { Story } = defineMeta({
		parameters: { layout: 'centered' },
		tags: ['!autodocs'],
		title: 'Llama Chat/Misc/StoreGuard'
	});
</script>

<Story
	asChild
	name="NoStoryReachesTheLiveStore"
	play={async () => {
		const answer = await fetch(`${STORE_URL}/api/groups`);

		// the request left for the same-origin /__store, which has no throwaway store here and refuses; :8124 never saw it
		await expect(answer.status).toBe(503);
		await expect(new URL(answer.url).pathname.startsWith('/__store/')).toBe(true);
		await expect(new URL(answer.url).port).not.toBe('8124');
	}}
>
	<p class="text-body-sm text-muted-foreground">The play function checks that :8124 is out of reach.</p>
</Story>
