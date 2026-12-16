/**
 * Excalidraw (MIT), mounted into one element by React (the same way LiveLine mounts its chart: React draws there and nothing else of the page is React).
 * THIS FILE AND EVERYTHING IT IMPORTS IS ONE LAZY CHUNK: Board.svelte loads it with `import()` when a Board tab opens, so the chat and Home never pay for it.
 *
 * What the board is, and is not (docs/plans/chat-whiteboard.md): the toolbar is Excalidraw's, trimmed here; the main menu is ours (save as PNG, SVG or JSON into the chat's
 * files, clear the board). Library browsing, embedded web pages, the text-to-diagram and AI dialogs and collaboration are not turned on, and the fonts are read from
 * our own folder (`window.EXCALIDRAW_ASSET_PATH`). One font is not shipped (Chinese, 12 MB): Excalidraw would build an address at https://esm.sh for it, so the build rewrites that address to the app's own origin (scripts/vite-plugin-board-font-fallback.ts, checked by scripts/check-board-chunks.mjs). The lookup is a 404 there, Chinese text uses the system font and nothing leaves the app.
 */
import '@excalidraw/excalidraw/index.css';
import { assetPath, isElementList, isIdle } from './board-mount-parts.ts';
import { screenRect, selectionOf } from './board-pick.ts';
import { isForbidden, withoutForbidden } from './board-safe.ts';
import {
	CaptureUpdateAction,
	Excalidraw,
	exportToBlob,
	exportToSvg,
	getNonDeletedElements,
	getSceneVersion,
	loadFromBlob,
	MainMenu,
	restoreElements,
	serializeAsJSON
} from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { BoardKind } from '#lib/services/board.service.ts';
import type { BoardSelection, ScreenRect } from '#lib/utils/board/board-selection.ts';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

export interface BoardOptions {
	/** the saved scene (the file's text), or null for an empty board */
	saved: string | null;
	dark: boolean;
	/** the scene changed (not a scroll or a selection): the page saves it soon. `shapes`: how many drawn things the board holds now */
	onChange: (shapes: number) => void;
	/** the selected shapes changed (or a text began or ended being typed): how many shapes are selected now. Not a save: selecting changes no file */
	onSelect: (selection: { count: number; editing: boolean }) => void;
	/** a choice in the board's menu */
	onExport: (kind: BoardKind) => void;
	/** Escape with nothing left to cancel: the page takes the focus back to the tab strip */
	onEscape: () => void;
}

export interface BoardMount {
	/** the board's scene is read; `restored` says whether the saved scene could be (false: it could not, and the board starts empty); `shapes` is how many drawn things it brought back */
	ready: Promise<{ restored: boolean; shapes: number }>;
	setTheme: (dark: boolean) => void;
	/** the scene as the file's text */
	serialize: () => string;
	/** every element, deleted ones too, as JSON text (what the model's board tools read and change) */
	elementsText: () => string;
	/** the model changed the board: these elements (JSON text, deleted ones too) replace the scene, as ONE undo step */
	replaceElements: (text: string) => void;
	/** the PNG, SVG or JSON export; throws a sentence a person can read when the board is empty */
	exportAs: (kind: BoardKind) => Promise<Blob>;
	/** the selected shapes now (a label counts as its shape), read from the live scene */
	selection: () => BoardSelection;
	/** where these shapes are on screen now (viewport pixels), or null when they are gone or the board is closed */
	rectOf: (ids: readonly string[]) => ScreenRect | null;
	/** the board's own box on screen */
	frame: () => ScreenRect;
	/** puts the keyboard focus on the drawing (once it is drawn: a moment after the board is ready) */
	focus: () => void;
	destroy: () => void;
}

export function mountBoard(host: HTMLElement, options: BoardOptions): BoardMount {
	window.EXCALIDRAW_ASSET_PATH = assetPath();

	const root: Root = createRoot(host);

	let api: ExcalidrawImperativeAPI | null = null;
	let dark = options.dark;
	let lastVersion = 0;
	let lastSelection = '';
	/** the selected-ids object of the last look: Excalidraw makes a new one when the selection changes, so the same one means nothing to read again */
	let lastSelected: AppState['selectedElementIds'] | null = null;
	let lastEditing = false;
	let destroyed = false;
	let announce: (restored: boolean, shapes: number) => void = () => undefined;
	let apiSet: () => void = () => undefined;

	// ready only when the scene is read AND the drawing's own handle exists: the model's board tools use that handle the moment the board is ready
	const apiReady = new Promise<void>((resolve) => {
		apiSet = resolve;
	});
	const sceneRead = new Promise<{ restored: boolean; shapes: number }>((resolve) => {
		announce = (restored, shapes) => resolve({ restored, shapes });
	});
	const ready = Promise.all([sceneRead, apiReady]).then(([scene]) => scene);
	const initial = (async () => {
		if (options.saved === null) return null;

		try {
			const scene = await loadFromBlob(
				new Blob([options.saved], { type: 'application/json' }),
				null,
				null
			);
			// a board file may carry things the board never draws (an iframe with HTML in it, an embedded page): they are dropped on the way in
			const elements = withoutForbidden(scene.elements);

			lastVersion = getSceneVersion(elements);
			announce(true, getNonDeletedElements(elements).length);

			// the person's Margin theme rules the colours; the saved view (where it was scrolled and zoomed) comes back
			return {
				appState: {
					scrollX: scene.appState.scrollX,
					scrollY: scene.appState.scrollY,
					viewBackgroundColor: scene.appState.viewBackgroundColor,
					zoom: scene.appState.zoom
				},
				elements,
				files: scene.files
			};
		} catch {
			announce(false, 0);

			return null;
		}
	})();

	void initial.then(() => options.saved === null && announce(true, 0));

	const scene = () => {
		if (!api) throw new Error('The board is still opening.');

		return {
			appState: api.getAppState(),
			elements: withoutForbidden(getNonDeletedElements(api.getSceneElements())),
			files: api.getFiles()
		};
	};
	const item = (label: string, kind: BoardKind) => {
		const props = {
			children: label,
			'data-testid': `board-export-${kind}`,
			key: kind,
			onSelect: () => options.onExport(kind)
		};

		return createElement(MainMenu.Item, props);
	};

	function draw() {
		if (destroyed) return;

		root.render(
			createElement(
				Excalidraw,
				{
					aiEnabled: false,
					autoFocus: false,
					excalidrawAPI: (next: ExcalidrawImperativeAPI) => {
						api = next;
						apiSet();
					},
					initialData: initial,
					langCode: 'en',
					name: 'board',
					onChange: (elements: readonly ExcalidrawElement[], state: AppState) => {
						// anything that got in by another way (a paste, a drop, an undo) is taken out again at once
						if (api && elements.some(isForbidden)) {
							api.updateScene({
								captureUpdate: CaptureUpdateAction.NEVER,
								elements: withoutForbidden(elements)
							});

							return;
						}

						// the selection is told even when the scene did not change (the scene-version return below is for saving only)
						const editing = state.editingTextElement !== null;

						if (state.selectedElementIds !== lastSelected || editing !== lastEditing) {
							lastSelected = state.selectedElementIds;
							lastEditing = editing;

							const picked = selectionOf(state, elements);
							const key = `${picked.editing ? 'e' : 's'}${picked.ids.join(',')}`;

							if (key !== lastSelection) {
								lastSelection = key;
								options.onSelect({ count: picked.ids.length, editing: picked.editing });
							}
						}

						const version = getSceneVersion(elements);

						if (version === lastVersion) return;

						lastVersion = version;
						options.onChange(getNonDeletedElements(elements).length);
					},
					// pasted Excalidraw data that carries a forbidden element is not pasted at all
					onPaste: (data) => !(data.elements ?? []).some(isForbidden),
					theme: dark ? 'dark' : 'light',
					UIOptions: {
						canvasActions: {
							changeViewBackgroundColor: true,
							clearCanvas: true,
							export: false,
							loadScene: false,
							saveAsImage: false,
							saveToActiveFile: false,
							toggleTheme: false
						},
						tools: { image: false }
					},
					validateEmbeddable: false
				},
				createElement(
					MainMenu,
					null,
					item('Save as PNG to this chat’s files', 'png'),
					item('Save as SVG to this chat’s files', 'svg'),
					item('Save as JSON to this chat’s files', 'json'),
					createElement(MainMenu.Separator, { key: 'line' }),
					createElement(MainMenu.DefaultItems.ClearCanvas, { key: 'clear' }),
					createElement(MainMenu.DefaultItems.ChangeCanvasBackground, { key: 'background' })
				)
			)
		);
	}

	const onKeydown = (event: KeyboardEvent) => {
		if (event.key !== 'Escape' || !api || !isIdle(api.getAppState())) return;

		event.stopPropagation();
		options.onEscape();
	};
	// a dropped file (a .excalidraw board, a picture) would replace or fill the scene: nothing is taken in by dropping
	const refuseDrop = (event: DragEvent) => {
		event.preventDefault();
		event.stopPropagation();
	};

	host.addEventListener('keydown', onKeydown, true);
	host.addEventListener('drop', refuseDrop, true);
	host.addEventListener('dragover', refuseDrop, true);
	draw();

	return {
		destroy() {
			destroyed = true;
			host.removeEventListener('keydown', onKeydown, true);
			host.removeEventListener('drop', refuseDrop, true);
			host.removeEventListener('dragover', refuseDrop, true);
			root.unmount();
			api = null;
		},
		elementsText() {
			if (!api) throw new Error('The board is still opening.');

			return JSON.stringify(api.getSceneElementsIncludingDeleted());
		},
		exportAs: async (kind) => {
			const { appState, elements, files } = scene();

			if (elements.length === 0) throw new Error('The board is empty: draw something first.');

			if (kind === 'json')
				return new Blob([serializeAsJSON(elements, appState, files, 'local')], {
					type: 'application/json'
				});

			const common = {
				appState: { ...appState, exportBackground: true, exportWithDarkMode: dark },
				elements,
				files
			};

			if (kind === 'png') return exportToBlob({ ...common, mimeType: 'image/png' });

			const svg = await exportToSvg(common);

			return new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' });
		},
		focus() {
			// React draws the board a moment after the call that asked for it: try on each frame for about two seconds
			let tries = 0;

			const attempt = () => {
				const target = host.querySelector<HTMLElement>('.excalidraw-container');

				if (target) {
					if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1'); // a plain div takes the focus only with a tabindex

					target.focus({ preventScroll: true });

					return;
				}

				if (!destroyed && tries++ < 120) requestAnimationFrame(attempt);
			};

			attempt();
		},
		frame() {
			const r = host.getBoundingClientRect();

			return { bottom: r.bottom, left: r.left, right: r.right, top: r.top };
		},
		ready,
		rectOf(ids) {
			return api ? screenRect(api.getAppState(), api.getSceneElements(), ids) : null;
		},
		replaceElements(text) {
			if (!api) throw new Error('The board is still opening.');

			const parsed: object = JSON.parse(text);

			if (!isElementList(parsed)) throw new Error('That is not a list of board elements.');

			const list = parsed;

			// the model may have removed a selected shape without the selection object changing: read the selection again at the next change
			lastSelected = null;
			api.updateScene({
				captureUpdate: CaptureUpdateAction.IMMEDIATELY,
				elements: withoutForbidden(restoreElements(list, null, { refreshDimensions: true }))
			});
		},
		selection() {
			if (!api) return { editing: false, ids: [] };

			return selectionOf(api.getAppState(), api.getSceneElements());
		},
		serialize() {
			const { appState, elements, files } = scene();

			return serializeAsJSON(elements, appState, files, 'local');
		},
		setTheme(next) {
			dark = next;
			draw();
		}
	};
}
