import { inferTypeFromDefault, normalizeJsonSchema } from '#lib/utils/mcp-schema.ts';
import { describe, expect, it } from 'vitest';

describe('inferTypeFromDefault', () => {
	it('names the type a default implies', () => {
		expect(inferTypeFromDefault('x')).toBe('string');
		expect(inferTypeFromDefault(false)).toBe('boolean');
		expect(inferTypeFromDefault(3)).toBe('integer');
		expect(inferTypeFromDefault(2.5)).toBe('number');
		expect(inferTypeFromDefault([])).toBe('array');
		expect(inferTypeFromDefault({})).toBe('object');
	});

	it('names none for null, undefined and a function', () => {
		expect(inferTypeFromDefault(null)).toBeUndefined();
		expect(inferTypeFromDefault(undefined)).toBeUndefined();
		expect(inferTypeFromDefault(() => 1)).toBeUndefined();
	});
});

describe('normalizeJsonSchema', () => {
	it('fills a missing type from the default and keeps a given type', () => {
		const out = normalizeJsonSchema({
			properties: { a: { default: 5 }, b: { default: 'x' }, c: { default: 5, type: 'string' }, d: { description: 'no default' } },
			type: 'object'
		});

		expect(out.properties).toEqual({
			a: { default: 5, type: 'integer' },
			b: { default: 'x', type: 'string' },
			c: { default: 5, type: 'string' },
			d: { description: 'no default' }
		});
	});

	it('leaves a property alone when its default implies no type', () => {
		const out = normalizeJsonSchema({ properties: { a: { default: null } } });

		expect(out.properties).toEqual({ a: { default: null } });
	});

	it('goes into nested properties', () => {
		const out = normalizeJsonSchema({ properties: { outer: { properties: { inner: { default: true } }, type: 'object' } } });

		expect(out.properties).toEqual({ outer: { properties: { inner: { default: true, type: 'boolean' } }, type: 'object' } });
	});

	it('goes into array items and their properties', () => {
		const out = normalizeJsonSchema({
			properties: { list: { items: { properties: { n: { default: 1.5 } }, type: 'object' }, type: 'array' } }
		});

		expect(out.properties).toEqual({ list: { items: { properties: { n: { default: 1.5, type: 'number' } }, type: 'object' }, type: 'array' } });
	});

	it('keeps a property that is not an object as it is', () => {
		const out = normalizeJsonSchema({ properties: { a: null, b: 'text' } });

		expect(out.properties).toEqual({ a: null, b: 'text' });
	});

	it('returns a new object and does not change the input', () => {
		const input = { properties: { a: { default: 5 } }, required: ['a'] };
		const out = normalizeJsonSchema(input);

		expect(out).not.toBe(input);
		expect(input.properties.a).toEqual({ default: 5 });
		expect(out.required).toEqual(['a']);
	});

	it('copies a schema with no properties', () => {
		expect(normalizeJsonSchema({ type: 'object' })).toEqual({ type: 'object' });
	});
});
