<script lang="ts">
	import { ModelBadge } from '#lib/components/app/index.ts';
	import { copyToClipboard } from '#lib/utils/index.ts';

	interface Props {
		displayedModel: string | null;
	}

	let { displayedModel }: Props = $props();

	function handleCopyModel() {
		void copyToClipboard(displayedModel ?? '');
	}
</script>

<ModelBadge model={displayedModel || undefined} onclick={handleCopyModel} />
