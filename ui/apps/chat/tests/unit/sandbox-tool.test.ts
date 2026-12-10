import { buildSandboxToolDefinition, SANDBOX_TOOL_DEFINITION } from '#lib/utils/sandbox-tool.ts';
import { describe, expect, it } from 'vitest';

describe('buildSandboxToolDefinition', () => {
	it('returns type "function"', () => {
		const def = buildSandboxToolDefinition(false);
		expect(def.type).toBe('function');
	});

	it('includes nerdamer description when includeSymbolicMath is true', () => {
		const def = buildSandboxToolDefinition(true);
		expect(def.function.description).toContain('nerdamer');
	});

	it('excludes nerdamer description when includeSymbolicMath is false', () => {
		const def = buildSandboxToolDefinition(false);
		expect(def.function.description).not.toContain('nerdamer');
	});

	it('always includes sandbox description prefix', () => {
		const defTrue = buildSandboxToolDefinition(true);
		const defFalse = buildSandboxToolDefinition(false);
		const prefix = 'Execute JS in a sandboxed browser worker';
		expect(defTrue.function.description).toContain(prefix);
		expect(defFalse.function.description).toContain(prefix);
	});

	it('requires code parameter', () => {
		const def = buildSandboxToolDefinition(false);
		expect(def.function.parameters.required).toEqual(['code']);
	});

	it('has code and timeout_ms properties', () => {
		const def = buildSandboxToolDefinition(false);
		const props = def.function.parameters.properties;
		expect(Object.keys(props)).toEqual(['code', 'timeout_ms']);
	});

	it('sets parameter type to object', () => {
		const def = buildSandboxToolDefinition(false);
		expect(def.function.parameters.type).toBe('object');
	});

	it('sets code property type to string', () => {
		const def = buildSandboxToolDefinition(false);
		expect(def.function.parameters.properties.code!.type).toBe('string');
	});

	it('sets timeout_ms property type to number', () => {
		const def = buildSandboxToolDefinition(false);
		expect(def.function.parameters.properties.timeout_ms!.type).toBe('number');
	});

	it('includes timeout description with default and max values', () => {
		const def = buildSandboxToolDefinition(false);
		const desc = def.function.parameters.properties.timeout_ms!.description!;
		expect(desc).toContain('default');
		expect(desc).toContain('max');
	});
});

describe('SANDBOX_TOOL_DEFINITION', () => {
	it('equals buildSandboxToolDefinition(true)', () => {
		expect(SANDBOX_TOOL_DEFINITION).toEqual(buildSandboxToolDefinition(true));
	});

	it('has a non-empty function name', () => {
		expect(SANDBOX_TOOL_DEFINITION.function.name.length).toBeGreaterThan(0);
	});
});
