/* Memory limits on the UI side (docs/plans/memory-v2.md section 7.1). The store's own are in store/src/chatstore/limits.py;
   the notes budget (12% of the window) is decided there, the UI only says how big the window is. */
export const MEMORY_LIMITS = {
	// Pinned facts ride in every request, so the count AND the total are capped.
	PINNED_MAX_FACTS: 30,
	PINNED_MAX_FACT_CHARS: 500,
	PINNED_MAX_TOTAL_CHARS: 6000
} as const;
