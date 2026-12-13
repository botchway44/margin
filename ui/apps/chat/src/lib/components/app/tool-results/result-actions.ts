/**
 * "Result actions": a small card under a tool result that offers the next step for what the result says (a Reconnect button under a sign-in error).
 * The tool block knows only this list, never a connector: a connector adds an entry (matches = does this result text carry my tag, component = the card).
 * The text of the result is all that is saved with a message, so a card must be derivable from it alone.
 */
import type { Component } from 'svelte';
import { connectorResultActions } from '#lib/components/app/connectors/result-actions.ts';

export interface ResultAction {
	id: string;
	/** `toolName` is the tool that produced the text: a card is drawn only for the tool a connector names, never for another tool's text that looks the same. */
	matches: (result: string | undefined, toolName: string | undefined) => boolean;
	component: Component<{ result: string | undefined; toolName?: string }>;
}

export const RESULT_ACTIONS: ResultAction[] = [...connectorResultActions];

/** The first action that recognises this result text of this tool, or null. */
export function resultActionFor(result: string | undefined, toolName?: string): ResultAction | null {
	return RESULT_ACTIONS.find((action) => action.matches(result, toolName)) ?? null;
}
