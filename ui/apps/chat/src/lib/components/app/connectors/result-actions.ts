/** The result actions connectors supply (see tool-results/result-actions.ts). Each is a card shown under a tool result whose text it recognises. */
import { reconnectFromResult } from '#lib/utils/google-tool.ts';
import type { ResultAction } from '#lib/components/app/tool-results/result-actions.ts';
import GoogleReconnectCard from './GoogleReconnectCard.svelte';

export const connectorResultActions: ResultAction[] = [{ component: GoogleReconnectCard, id: 'reconnect', matches: (result) => reconnectFromResult(result) !== null }];
