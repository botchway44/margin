/** The result actions connectors supply (see tool-results/result-actions.ts). Each is a card shown under a tool result whose text it recognises. */
import ChangeApproveCard from '#lib/components/app/changes/ChangeApproveCard.svelte';
import { changeIdFromResult } from '#lib/utils/change-approve.ts';
import { reconnectFromResult } from '#lib/utils/google-tool.ts';
import type { ResultAction } from '#lib/components/app/tool-results/result-actions.ts';
import GoogleReconnectCard from './GoogleReconnectCard.svelte';

export const connectorResultActions: ResultAction[] = [
	{ component: GoogleReconnectCard, id: 'reconnect', matches: (result) => reconnectFromResult(result) !== null },
	{ component: ChangeApproveCard, id: 'change', matches: (result, toolName) => changeIdFromResult(result, false, toolName) !== null }
];
