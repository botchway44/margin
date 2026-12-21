/**
 * Which viewer a file opens in (the side panel's FileViewer), by its name and the kind the store gave it. The same answer for a chat's own file (`@chat/...`), the sandbox's and a file of an
 * attached folder (`@root/...`): the tab id says where the bytes are, never how they are shown. `text` covers markdown (preview), code, csv/json and anything else read as text (with Ask on the words);
 * a file the text view cannot read (too big, binary) says so there and offers the button that opens it in a window.
 */
export type Viewer = 'pdf' | 'docx' | 'image' | 'text';

export function viewerOf(file: { name: string; kind: string }): Viewer {
	const name = file.name.toLowerCase();

	if (name.endsWith('.pdf')) return 'pdf';

	if (name.endsWith('.docx')) return 'docx';

	return file.kind === 'image' ? 'image' : 'text';
}
