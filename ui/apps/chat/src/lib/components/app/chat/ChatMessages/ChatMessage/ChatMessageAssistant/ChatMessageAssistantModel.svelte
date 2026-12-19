<script lang="ts">
	import { ModelBadge } from '#lib/components/app/index.ts';
	import { copyToClipboard } from '#lib/utils/index.ts';

	interface Props {
		displayedModel: string | null;
		/** The exact model string the server reported for this reply, shown as the tooltip. */
		modelPath?: string;
	}

	let { displayedModel, modelPath }: Props = $props();

	function handleCopyModel() {
		void copyToClipboard(displayedModel ?? '');
	}
</script>

<ModelBadge model={displayedModel || undefined} onclick={handleCopyModel} title={modelPath} />
