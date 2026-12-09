/** Builds what a marked-up PDF sends: only the chosen pages, each as one marked picture, and one message (docs/plans/annotate.md 5.2). */
import type { PagedSource, Surface } from '#lib/stores/annotate.svelte.ts';
import { composeMessage } from '#lib/utils/annotate/compose.ts';
import { flattenMarks } from '#lib/utils/annotate/flatten.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { marksForPages } from '#lib/utils/annotate/pdf-pages.ts';
import { pictureToUpload } from '#lib/utils/annotate/send.ts';

export interface PagedSend {
	message: string;
	files: ChatUploadedFile[];
}

export async function buildPagedSend(
	surface: Surface,
	source: PagedSource,
	marks: Mark[],
	pages: number[],
	withPicture: boolean
): Promise<PagedSend> {
	// the numbers in the message and on the pictures count over the sent pages only, so they agree with each other
	const chosen = marksForPages(marks, pages);
	const read = await Promise.all(
		chosen.map(async (m) => ({ ...m, covered: (await source.textUnder(m.page, m)) || undefined }))
	);
	const message = composeMessage({
		kindLabel: surface.kindLabel,
		marks: read,
		paged: true,
		source: surface.source,
		title: surface.title,
		withPicture
	});
	const files: ChatUploadedFile[] = [];

	if (withPicture) {
		const base = surface.title.replace(/\.[a-z0-9]{2,5}$/i, '') || 'document';

		// one picture per page, in page order
		for (const page of [...pages].sort((a, b) => a - b)) {
			const flat = await flattenMarks((await source.render(page)).picture, read, { page });

			files.push(await pictureToUpload(flat.png, `${base} (page ${page}, marked up).png`));
		}
	}

	return { files, message };
}
