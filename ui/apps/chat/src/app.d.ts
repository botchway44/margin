// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces

import { ModelModality, ServerModelStatus, ServerRole } from '#lib/enums/index.ts';
// Import chat types from dedicated module
import type {
	// API types
	ApiChatCompletionRequest,
	ApiChatCompletionResponse,
	ApiChatCompletionStreamChunk,
	ApiChatCompletionToolCall,
	ApiChatCompletionToolCallDelta,
	ApiChatMessageContentPart,
	ApiChatMessageData,
	ApiContextSizeError,
	ApiErrorResponse,
	ApiLlamaCppServerProps,
	ApiModelDataEntry,
	ApiModelLoadStage,
	ApiModelsDownloadRequest,
	ApiModelsDownloadResponse,
	ApiModelsListResponse,
	ApiModelsLoadResponse,
	ApiModelsSseData,
	ApiModelsSseEvent,
	ApiModelsSseProgress,
	ApiModelsUnloadResponse,
	ApiProcessingState,
	ChatAttachmentDisplayItem,
	// Chat types
	ChatMessagePromptProgress,
	ChatMessageSiblingInfo,
	ChatMessageTimings,
	ChatMessageType,
	ChatRole,
	ChatUploadedFile,
	// Database types
	DatabaseConversation,
	DatabaseMessage,
	DatabaseMessageExtra,
	DatabaseMessageExtraAudioFile,
	DatabaseMessageExtraImageFile,
	DatabaseMessageExtraLegacyContext,
	DatabaseMessageExtraPdfFile,
	DatabaseMessageExtraTextFile,
	DatabaseMessageExtraVideoFile,
	ExportedConversation,
	ExportedConversations,
	ModelLoadProgress,
	// Model types
	ModelModalities,
	ModelOption,
	// Settings types
	SettingsChatServiceOptions,
	SettingsConfigType,
	SettingsConfigValue,
	SettingsFieldConfig
} from '#lib/types/index.ts';

declare global {
	// namespace App {
	// interface Error {}
	// interface Locals {}
	// interface PageData {}
	// interface PageState {}
	// interface Platform {}
	// }

	export {
		// API types
		ApiChatCompletionRequest,
		ApiChatCompletionResponse,
		ApiChatCompletionStreamChunk,
		ApiChatCompletionToolCall,
		ApiChatCompletionToolCallDelta,
		ApiChatMessageData,
		ApiChatMessageContentPart,
		ApiContextSizeError,
		ApiErrorResponse,
		ApiLlamaCppServerProps,
		ApiModelDataEntry,
		ApiModelLoadStage,
		ModelDownloadProgress,
		ApiModelsSseProgress,
		ApiModelsSseData,
		ApiModelsSseDownloadProgressData,
		ApiModelsSseEvent,
		ApiModelsListResponse,
		ApiModelsLoadResponse,
		ApiModelsDownloadRequest,
		ApiModelsDownloadResponse,
		ApiModelsUnloadResponse,
		ApiProcessingState,
		// Chat types
		ChatAttachmentDisplayItem,
		ChatMessagePromptProgress,
		ChatMessageSiblingInfo,
		ChatMessageTimings,
		ChatMessageType,
		ChatRole,
		ChatUploadedFile,
		// Database types
		DatabaseConversation,
		DatabaseMessage,
		DatabaseMessageExtra,
		DatabaseMessageExtraAudioFile,
		DatabaseMessageExtraVideoFile,
		DatabaseMessageExtraImageFile,
		DatabaseMessageExtraTextFile,
		DatabaseMessageExtraPdfFile,
		DatabaseMessageExtraLegacyContext,
		ExportedConversation,
		ExportedConversations,
		// Enum types
		ModelModality,
		ServerRole,
		ServerModelStatus,
		// Model types
		ModelModalities,
		ModelOption,
		ModelLoadProgress,
		// Settings types
		SettingsChatServiceOptions,
		SettingsConfigValue,
		SettingsFieldConfig,
		SettingsConfigType
	};
}

declare global {
	interface Window {
		idxCodeBlock?: number;

		/** Where the whiteboard (Excalidraw) reads its fonts from: set to our own folder before it starts, so it never asks a CDN (the whiteboard's mount module) */
		EXCALIDRAW_ASSET_PATH?: string;

		// Only in the desktop app (desktop/preload.js)
		desktop?: {
			titlebar?: boolean;
			computer?: { run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> };
			google?: { run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> };
			schedule?: { run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> };
			onShowBrowserPanel?: (callback: () => void) => void;
			/** what the person did in the ask toolbar or the comment box (the overlay above the live page, desktop/browser/overlays.js): the page checks each message again (`readOverlayEvent`) */
			onAskOverlay?: (callback: (event: object) => void) => () => void;
			/** The person chose "Pin Selected Words" on a page in the app's Browser: what the main process sends is checked again by the page (`pinWebPayload`). */
			onPinWords?: (callback: (words: object) => void) => void;
			/** the person asked about words selected on the live browser page (right-click item or Shift+Cmd+A with the page focused): { ok, text, title, url } or { ok: false, reason }; the page checks it again (`readWebWords`) */
			onAskWords?: (callback: (words: object) => void) => void;
			/** the person chose Ask About Selection (Shift+Cmd+A) in the desktop menu: the page asks about its own selection (desktop/main.js) */
			onAskShortcut?: (callback: () => void) => void;
			/** Opens the model chooser (the first-run page): in this window when no model works (the notice's "Set up a model" button), or with reason `change` in a window over this one (Models > Get another model). */
			models?: {
				openChooser: (args: { reason: 'no-model' | 'missing-file' | 'down' | 'change' }) => Promise<{ ok?: boolean; error?: string }>;
				/** the desktop watchdog gave up on a model the person wants running (never true for a model stopped on purpose) */
				gaveUp: () => Promise<{ gaveUp: boolean }>;
			};
			services?: { run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> };
			browser?: { run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> };
			/** Ends the process of one interactive drawing's frame (by its name); only the app's own page can call it. */
			/** A picture of a region of this window's own side panel (desktop/capture.js: the main window only, no screen). `within` is the side panel's box as the page sees it; `width` and `height` are the picture's own size. */
			capture?: {
				panel: (rect: { x: number; y: number; width: number; height: number; within?: { x: number; y: number; width: number; height: number } }) => Promise<{ ok: boolean; url?: string; width?: number; height?: number; error?: string }>;
			};
			explain?: { killFrame: (name: string) => Promise<boolean> };
			/** Show in Finder (desktop/reveal.js): the chat's id and a path RELATIVE to its folder, never a machine path. The app only reveals the item; it never opens it. */
			files?: {
				reveal: (chat: string, path: string) => Promise<{ ok: boolean; error?: string }>;
				/** where a dropped or picked file lives on this Mac ('' when it has no place); display only (desktop/preload.js) */
				pathOf?: (file: File) => string;
			};
			pickFolder?: (options?: { title?: string }) => Promise<string | null>;
			/** The native "open a folder" dialog for the whole app: sets the opened folder and reloads the page. */
			openFolder?: () => Promise<string | null>;
		};

		// File System Access API - not in the DOM lib and unavailable in some browsers
		showDirectoryPicker?: (options?: {
			id?: string;
			mode?: 'read' | 'readwrite';
			startIn?: FileSystemHandle | string;
		}) => Promise<FileSystemDirectoryHandle>;
	}
}
