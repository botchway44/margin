/**
 * The one key handler. A component binds the shortcuts it can act on with `onShortcut('<registry id>', fn)` while it is mounted (and
 * calls the returned function, or returns it from `onMount`, to let go); the root layout feeds every keydown to `handleShortcutKeydown`.
 * What a key means, and every key's name, comes from the registry (constants/shortcut-registry.ts). One window listener, so a key can
 * never fire twice.
 */
import { isTypingTarget, matchShortcut, type ShortcutId } from '#lib/constants/shortcut-registry.ts';

/** A handler returns false when the key is not its to take here (no tab to close): the key then keeps its default. */
type Handler = () => void | false;

const handlers = new Map<ShortcutId, Handler>();

/** Binds a handler to a registered shortcut; returns the function that unbinds it. */
export function onShortcut(id: ShortcutId, handler: Handler): () => void {
	handlers.set(id, handler);

	return () => {
		if (handlers.get(id) === handler) handlers.delete(id);
	};
}

/** Runs the handler of the shortcut the key press is, if one is bound. Returns whether it acted. */
export function handleShortcutKeydown(event: KeyboardEvent, isApple: boolean): boolean {
	if (event.defaultPrevented || event.isComposing) return false;

	const def = matchShortcut(event, isApple);
	const handler = def && handlers.get(def.id);

	// a registered key without Cmd would stay out of text fields; every entry has Cmd today
	if (!def || !handler || (!(event.metaKey || event.ctrlKey) && isTypingTarget(event.target))) return false;

	if (handler() === false) return false;

	event.preventDefault();

	return true;
}
