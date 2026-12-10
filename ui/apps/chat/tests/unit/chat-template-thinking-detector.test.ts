import { detectThinkingSupport, detectThinkingSupportWithReason } from '#lib/utils/chat-template-thinking-detector.ts';
import { describe, expect, it } from 'vitest';

describe('detectThinkingSupport', () => {
	it('returns false for empty or falsy input', () => {
		expect(detectThinkingSupport('')).toBe(false);
		expect(detectThinkingSupport(null as unknown as string)).toBe(false);
		expect(detectThinkingSupport(undefined as unknown as string)).toBe(false);
	});

	it('returns false for a plain template with no thinking patterns', () => {
		expect(detectThinkingSupport('Hello {{ user_name }}, how can I help?')).toBe(false);
	});

	it('detects enable_thinking kwarg variable in Jinja2 expression', () => {
		expect(detectThinkingSupport('{{ enable_thinking }}')).toBe(true);
		expect(detectThinkingSupport('{% if enable_thinking %}yes{% endif %}')).toBe(true);
	});

	it('detects reasoning_effort kwarg variable', () => {
		expect(detectThinkingSupport('{{ reasoning_effort }}')).toBe(true);
	});

	it('detects thinking_budget kwarg variable', () => {
		expect(detectThinkingSupport('{{ thinking_budget }}')).toBe(true);
	});

	it('detects thinking conditional patterns', () => {
		expect(detectThinkingSupport('{% if enable_thinking is defined %}')).toBe(true);
		expect(detectThinkingSupport('{% if thinking == true %}')).toBe(true);
		expect(detectThinkingSupport('{% if not enable %}')).toBe(true);
		expect(detectThinkingSupport('{% if ns.enable_thinking %}')).toBe(true);
	});

	it('detects paired thinking tag patterns', () => {
		expect(detectThinkingSupport('some text <think>thinking</think> more text')).toBe(true);
		expect(detectThinkingSupport('<|channel>thought reasoning<|channel|>')).toBe(true);
		expect(detectThinkingSupport('<|think|>content</|think|>')).toBe(true);
	});

	it('detects self-closing thinking tag (no end tag required)', () => {
		expect(detectThinkingSupport('some <think></think>')).toBe(true);
	});

	it('returns false for start tag without matching end tag when end is required', () => {
		expect(detectThinkingSupport('only <think> without closing')).toBe(false);
	});
});

describe('detectThinkingSupportWithReason', () => {
	it('returns no-template reason for empty input', () => {
		const result = detectThinkingSupportWithReason('');
		expect(result.supported).toBe(false);
		expect(result.reason).toBe('No chat template available');
	});

	it('returns kwarg name in reason when kwarg is found', () => {
		const result = detectThinkingSupportWithReason('{{ enable_thinking }}');
		expect(result.supported).toBe(true);
		expect(result.reason).toContain('enable_thinking');
	});

	it('returns conditional reason for thinking conditional', () => {
		const result = detectThinkingSupportWithReason('{% if thinking is defined %}');
		expect(result.supported).toBe(false);
		expect(result.reason).toBe('No thinking patterns found');
	});

	it('returns tag info in reason for paired tags', () => {
		const result = detectThinkingSupportWithReason('text <think>reasoning</think> text');
		expect(result.supported).toBe(true);
		expect(result.reason).toContain('<think>');
		expect(result.reason).toContain('</think>');
	});

	it('returns no-patterns reason when nothing matches', () => {
		const result = detectThinkingSupportWithReason('plain template with no thinking');
		expect(result.supported).toBe(false);
		expect(result.reason).toBe('No thinking patterns found');
	});
});
