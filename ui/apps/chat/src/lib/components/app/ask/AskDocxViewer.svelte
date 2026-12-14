<script lang="ts">
	/**
	 * A Word file (.docx) in the Files tab (docs/plans/select-and-ask.md 3.7, S5). It fetches the file's bytes (never more than the cap), reads the words in the
	 * page itself (`parseDocx`: nothing is fetched, run or rendered as HTML from the file) and shows them as a page the person can select in. A file it cannot
	 * show says so in one plain line: the store's Open button in the header still opens it in the system's own app.
	 */
	import AskDocxView from '#lib/components/app/ask/AskDocxView.svelte';
	import AskFileButton from '#lib/components/app/ask/AskFileButton.svelte';
	import AskPanelPicture from '#lib/components/app/ask/AskPanelPicture.svelte';
	import LoadError from '#lib/components/app/misc/LoadError.svelte';
	import SkeletonText from '#lib/components/app/misc/SkeletonText.svelte';
	import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';
	import { artifactUrl } from '#lib/services/home.service.ts';
	import { readDocxBytes } from '#lib/utils/docx/load.ts';
	import { type DocxDoc, parseDocx } from '#lib/utils/docx/parse.ts';
	import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';

	interface Props {
		file: { path: string; name: string; size: number; modified: number };
	}

	let { file }: Props = $props();

	type Why = 'not-docx' | 'too-big' | 'bad';

	let doc = $state<DocxDoc | null>(null);
	let refused = $state<Why | null>(null);
	let failed = $state(false);
	let loading = $state(true);

	const SAY: Record<Why, string> = {
		bad: 'This Word file could not be read safely, so it is not shown here.',
		'not-docx': 'This is not a Word file (.docx) the app can read, so it is not shown here.',
		'too-big': 'This Word file is too big to show here (over 10 MB, or too much inside it).'
	};
	const version = $derived(`${file.modified}:${file.size}`);
	// the words as one text, a paragraph to a line: what "Ask about this file" sends
	const whole = $derived(doc ? doc.paragraphs.map((p) => `${p.text}\n`).join('') : '');

	function read(path: string, size: number) {
		doc = null;
		refused = null;
		failed = false;
		loading = true;

		// the store lists the size: a file over the cap is not even downloaded
		if (size > ASK_DOCX.MAX_FILE_BYTES) {
			refused = 'too-big';
			loading = false;

			return;
		}

		void fetch(artifactUrl(path), { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) })
			.then(readDocxBytes)
			.then((bytes) => {
				if (file.path !== path) return;

				const result = bytes ? parseDocx(bytes) : ({ ok: false, reason: 'too-big' } as const);

				if (result.ok) doc = result.doc;
				else refused = result.reason;
			})
			.catch(() => {
				if (file.path === path) failed = true;
			})
			.finally(() => {
				if (file.path === path) loading = false;
			});
	}

	$effect(() => {
		read(file.path, file.size);
	});
</script>

{#if loading}
	<SkeletonText class="p-3" lineClass="h-[1.1rem]" lines={8} />
{:else if failed}
	<div class="p-3">
		<LoadError
			back={false}
			onretry={() => read(file.path, file.size)}
			testid="askdocx-load"
			what="this file"
		/>
	</div>
{:else if refused}
	<p class="p-3 text-body-sm text-muted-foreground" data-testid="askdocx-error" role="alert">
		{SAY[refused]} Use the button at the top right to open it.
	</p>
{:else if doc}
	<div class="flex h-full min-h-0 flex-col" data-testid="askdocx">
		<div class="flex items-center border-b border-border px-3 py-1">
			<AskFileButton from="docx" name={file.name} path={file.path} text={whole} {version} />
		</div>

		<div class="min-h-0 flex-1">
			<AskPanelPicture surface={{ from: 'docx', title: file.name, version, where: file.path }}>
				<AskDocxView {doc} name={file.name} path={file.path} {version} />
			</AskPanelPicture>
		</div>
	</div>
{/if}
