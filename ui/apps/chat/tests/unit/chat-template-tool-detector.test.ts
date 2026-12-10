import { detectToolUseSupport } from '#lib/utils/chat-template-tool-detector.ts';
import { describe, expect, it } from 'vitest';

describe('detectToolUseSupport', () => {
	it('returns false for empty or falsy input', () => {
		expect(detectToolUseSupport('')).toBe(false);
		expect(detectToolUseSupport(null as unknown as string)).toBe(false);
		expect(detectToolUseSupport(undefined as unknown as string)).toBe(false);
	});

	it('returns false for a plain template with no tool patterns', () => {
		expect(detectToolUseSupport('Hello {{ user_name }}, how can I help?')).toBe(false);
		expect(detectToolUseSupport('Simple text without any special tokens')).toBe(false);
	});

	it('detects Jinja tools variable in expression', () => {
		expect(detectToolUseSupport('{{ tools }}')).toBe(true);
		expect(detectToolUseSupport('{% if tools %}yes{% endif %}')).toBe(true);
		expect(detectToolUseSupport('{{ tools | length }}')).toBe(true);
	});

	it('detects tool_call token (case insensitive)', () => {
		expect(detectToolUseSupport('some tool_call here')).toBe(true);
		expect(detectToolUseSupport('TOOL_CALL token')).toBe(true);
		expect(detectToolUseSupport('Tool_Call mixed case')).toBe(true);
	});

	it('detects tool_calls token', () => {
		expect(detectToolUseSupport('tool_calls array')).toBe(true);
		expect(detectToolUseSupport('TOOL_CALLS uppercase')).toBe(true);
	});

	it('detects function_call token', () => {
		expect(detectToolUseSupport('function_call token')).toBe(true);
		expect(detectToolUseSupport('FUNCTION_CALL uppercase')).toBe(true);
	});

	it('detects tool_use token', () => {
		expect(detectToolUseSupport('tool_use token')).toBe(true);
		expect(detectToolUseSupport('TOOL_USE uppercase')).toBe(true);
	});

	it('detects <tool and <|tool tokens', () => {
		expect(detectToolUseSupport('<tool>')).toBe(true);
		expect(detectToolUseSupport('<|tool|>')).toBe(true);
		expect(detectToolUseSupport('text <tool_call> more')).toBe(true);
	});

	it('does not detect partial matches that are not in the token list', () => {
		expect(detectToolUseSupport('tool')).toBe(false);
		expect(detectToolUseSupport('call')).toBe(false);
		expect(detectToolUseSupport('function')).toBe(false);
	});
});