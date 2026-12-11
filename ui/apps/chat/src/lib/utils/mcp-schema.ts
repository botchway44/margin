/**
 * Tidies the JSON Schema an MCP server sends for a tool's arguments, before it is offered to the model. Some servers leave `type` off a property
 * and give only a `default`; the model needs the type, so it is worked out from the default. Pure: nothing here reads a store.
 */

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** The JSON Schema type a default value implies, or `undefined` when it implies none (null, undefined, a function). */
export function inferTypeFromDefault(value: unknown): string | undefined {
	if (typeof value === 'string') return 'string';

	if (typeof value === 'boolean') return 'boolean';

	if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';

	if (Array.isArray(value)) return 'array';

	if (value !== null && typeof value === 'object') return 'object';

	return undefined;
}

/**
 * Recursively normalize a JSON Schema object: infers `type` from `default`
 * for properties / items that omit it, and descends into nested `properties`
 * and `items`. Returns a new object -- does not mutate the input.
 */
export function normalizeJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
	if (!schema || typeof schema !== 'object') return schema;

	const normalized: Record<string, unknown> = { ...schema };
	const props = normalized.properties;

	if (isObject(props)) {
		const normalizedProps: Record<string, unknown> = {};

		for (const [key, prop] of Object.entries(props)) {
			if (!isObject(prop)) {
				normalizedProps[key] = prop;

				continue;
			}

			const normalizedProp: Record<string, unknown> = { ...prop };

			if (!normalizedProp.type && normalizedProp.default !== undefined) {
				const inferred = inferTypeFromDefault(normalizedProp.default);

				if (inferred) normalizedProp.type = inferred;
			}

			if (normalizedProp.properties) {
				Object.assign(normalizedProp, normalizeJsonSchema(normalizedProp));
			}

			const items = normalizedProp.items;

			if (isObject(items)) {
				normalizedProp.items = normalizeJsonSchema(items);
			}

			normalizedProps[key] = normalizedProp;
		}

		normalized.properties = normalizedProps;
	}

	return normalized;
}
