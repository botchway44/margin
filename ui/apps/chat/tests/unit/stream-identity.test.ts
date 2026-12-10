import { streamIdentity } from '#lib/utils/stream-identity.ts';
import { describe, expect, it } from 'vitest';

describe('streamIdentity', () => {
	it('returns empty string when conversationId is empty', () => {
		expect(streamIdentity('')).toBe('');
	});

	it('returns empty string when conversationId is null', () => {
		expect(streamIdentity(null as unknown as string)).toBe('');
	});

	it('returns empty string when conversationId is undefined', () => {
		expect(streamIdentity(undefined as unknown as string)).toBe('');
	});

	it('returns conversationId alone when model is not provided', () => {
		expect(streamIdentity('conv-123')).toBe('conv-123');
	});

	it('returns conversationId alone when model is null', () => {
		expect(streamIdentity('conv-123', null)).toBe('conv-123');
	});

	it('returns conversationId alone when model is empty string', () => {
		expect(streamIdentity('conv-123', '')).toBe('conv-123');
	});

	it('appends model with :: separator when model is provided', () => {
		expect(streamIdentity('conv-123', 'gpt-4')).toBe('conv-123::gpt-4');
	});

	it('handles model names with special characters', () => {
		expect(streamIdentity('conv-1', 'model:v2.0')).toBe('conv-1::model:v2.0');
	});

	it('handles conversation IDs with special characters', () => {
		expect(streamIdentity('user/abc-123', 'gpt-4')).toBe('user/abc-123::gpt-4');
	});

	it('returns empty string even when model is provided but conversationId is empty', () => {
		expect(streamIdentity('', 'gpt-4')).toBe('');
	});

	it('produces different identities for different models on same conversation', () => {
		const a = streamIdentity('conv-1', 'model-a');
		const b = streamIdentity('conv-1', 'model-b');
		expect(a).not.toBe(b);
	});

	it('produces different identities for different conversations on same model', () => {
		const a = streamIdentity('conv-1', 'gpt-4');
		const b = streamIdentity('conv-2', 'gpt-4');
		expect(a).not.toBe(b);
	});
});