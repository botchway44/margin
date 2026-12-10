import { SW_CONFIG } from '#lib/constants/index.ts';

/** True while the page is young enough that a new build can replace it without losing anything the person has started. */
export function shouldApplyAtOnce(pageAgeMs: number): boolean {
	return pageAgeMs < SW_CONFIG.APPLY_AT_ONCE_MS;
}
