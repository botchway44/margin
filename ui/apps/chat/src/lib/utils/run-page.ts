import { ROUTES } from '#lib/constants/index.ts';
import type { ScheduledRunRef } from '#lib/types/database.d.ts';

/**
 * Whether the page on screen is a scheduled run's own chat, and which run. Decided from the route and the chat that
 * route shows, never from the "active conversation" alone: that one stays set after you leave the chat, which once put
 * the Runs panel on Home and the Scheduled pages.
 */
export function runPageRef(routeId: string | null, paramId: string | undefined, conversation: { id: string; scheduledRun?: ScheduledRunRef } | undefined): ScheduledRunRef | null {
	if (routeId !== ROUTES.CHAT || !paramId || conversation?.id !== paramId) return null;

	return conversation.scheduledRun ?? null;
}
