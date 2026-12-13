/**
 * "Result actions": a small card under a tool result that offers the next step for what the result says (a Reconnect button under a sign-in error).
 * The tool block knows only this list, never a connector: a connector adds an entry (matches = does this result text carry my tag, component = the card).
 * The text of the result is all that is saved with a message, so a card must be derivable from it alone.
 */
import type { Component } from 'svelte';
import { connectorResultActions } from '#lib/components/app/connectors/result-actions.ts';

export interface ResultAction {
	id: string;
	matches: (result: string | undefined) => boolean;
	component: Component<{ result: string | undefined }>;
}

export const RESULT_ACTIONS: ResultAction[] = [...connectorResultActions];

/** The first action that recognises this result text, or null. */
export function resultActionFor(result: string | undefined): ResultAction | null {
	return RESULT_ACTIONS.find((action) => action.matches(result)) ?? null;
}
