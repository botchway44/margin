/* Memory limits on the UI side (docs/plans/memory-v2.md section 7.1). The store's own are in store/src/chatstore/limits.py;
   the notes budget (12% of the window) is decided there, the UI only says how big the window is. */
export const MEMORY_LIMITS = {
	// Pinned facts ride in every request, so the count AND the total are capped. The store holds the same numbers (PIN_MAX, PIN_TEXT_CHARS, PIN_TOTAL_CHARS in store limits.py;
	// tests/pins/test_pins.py checks they agree) and keeps pins in chats/<chat>/pins.jsonl; the UI reads pins from the store and builds its block from this copy of the limits (utils/pins-block.ts) until the store serves them (docs/plans/pins.md).
	PINNED_MAX_FACTS: 30,
	PINNED_MAX_FACT_CHARS: 500,
	PINNED_MAX_TOTAL_CHARS: 6000
} as const;
