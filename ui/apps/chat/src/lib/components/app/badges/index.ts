/**
 *
 * BADGES & INDICATORS
 *
 * Small visual indicators for status and metadata.
 *
 */

/** Generic info badge with optional tooltip and click handler. */
export { default as BadgeInfo } from './BadgeInfo.svelte';

/** Badge indicating model modality (vision, audio, tools). */
export { default as BadgesModality } from './BadgesModality.svelte';

/** The one count badge: a number in a pill beside a title, tab or nav item (primary for "needs you", quiet for totals). */
export { default as CountBadge } from './CountBadge.svelte';

/** Red warning-triangle badge for a feature that sends text off this Mac (colour AND shape, never amber). */
export { default as BadgeOffMac } from './BadgeOffMac.svelte';
