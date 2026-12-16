import { listBoardTemplates } from '#lib/services/board-template.service.ts';

/** The names of the whiteboard templates, for the `/board` and `/interview` picker to list (a name typed after the command is what picks one). Read once from the store; never throws. */
class BoardTemplateNames {
	names = $state<string[]>([]);
	private asked = false;

	async load(): Promise<void> {
		if (this.asked) return;

		this.asked = true;

		try {
			this.names = await listBoardTemplates();
		} catch {
			this.asked = false; // the store did not answer: the next time the form opens asks again; the picker shows its plain text meanwhile
		}
	}
}

export const boardTemplateNames = new BoardTemplateNames();
