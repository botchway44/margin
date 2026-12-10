import { getToolUi, getToolDisplay, getToolArgNames } from '#lib/utils/tool-ui.ts';
import { ToolSource } from '#lib/enums/tools.enums.ts';
import type { OpenAIToolDefinition, ToolEntry, ToolUiEntry } from '#lib/types/index.ts';
import { describe, expect, it } from 'vitest';

describe('getToolUi', () => {
	it('returns null for undefined', () => {
		expect(getToolUi(undefined)).toBe(null);
	});

	it('returns null for empty string', () => {
		expect(getToolUi('')).toBe(null);
	});

	it('returns null for an unknown tool name', () => {
		expect(getToolUi('__nonexistent_tool_xyz__')).toBe(null);
	});
});

describe('getToolDisplay', () => {
	it('returns capitalized name for a non-server/browser tool with no UI entry', () => {
		const entry: ToolEntry = {
			source: ToolSource.FUNCTION,
			definition: {
				type: 'function',
				function: { name: 'my_tool', description: '', parameters: {} },
			},
		};

		const result = getToolDisplay(entry);

		expect(result.icon).toBe(null);
		expect(result.label).toBe('My tool');
	});

	it('returns capitalized name for a server tool with no UI entry', () => {
		const entry: ToolEntry = {
			source: ToolSource.SERVER,
			definition: {
				type: 'function',
				function: { name: 'unknown_server_tool', description: '', parameters: {} },
			},
		};

		const result = getToolDisplay(entry);

		expect(result.icon).toBe(null);
		expect(result.label).toBe('Unknown server tool');
	});

	it('handles a single-word name correctly', () => {
		const entry: ToolEntry = {
			source: ToolSource.FUNCTION,
			definition: {
				type: 'function',
				function: { name: 'search', description: '', parameters: {} },
			},
		};

		const result = getToolDisplay(entry);

		expect(result.label).toBe('Search');
	});

	it('handles names with hyphens', () => {
		const entry: ToolEntry = {
			source: ToolSource.FUNCTION,
			definition: {
				type: 'function',
				function: { name: 'fetch-url', description: '', parameters: {} },
			},
		};

		const result = getToolDisplay(entry);

		expect(result.label).toBe('Fetch url');
	});
});

describe('getToolArgNames', () => {
	it('returns argument names from a definition with properties', () => {
		const definition: OpenAIToolDefinition = {
			type: 'function',
			function: {
				name: 'test',
				description: '',
				parameters: {
					type: 'object',
					properties: { query: { type: 'string' }, limit: { type: 'number' } },
				},
			},
		};

		expect(getToolArgNames(definition)).toEqual(['query', 'limit']);
	});

	it('returns empty array when parameters is undefined', () => {
		const definition: OpenAIToolDefinition = {
			type: 'function',
			function: { name: 'test', description: '', parameters: undefined },
		};

		expect(getToolArgNames(definition)).toEqual([]);
	});

	it('returns empty array when properties is missing', () => {
		const definition: OpenAIToolDefinition = {
			type: 'function',
			function: { name: 'test', description: '', parameters: { type: 'object' } },
		};

		expect(getToolArgNames(definition)).toEqual([]);
	});
});
