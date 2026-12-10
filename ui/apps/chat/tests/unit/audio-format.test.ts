import { isServerDecodableAudio, getAudioInputFormat } from '#lib/utils/audio-format.ts';
import { describe, expect, it } from 'vitest';

describe('isServerDecodableAudio', () => {
	it('returns true for WAV MIME types', () => {
		expect(isServerDecodableAudio('audio/wav')).toBe(true);
		expect(isServerDecodableAudio('audio/wave')).toBe(true);
		expect(isServerDecodableAudio('audio/x-wav')).toBe(true);
		expect(isServerDecodableAudio('audio/x-wave')).toBe(true);
		expect(isServerDecodableAudio('audio/vnd.wave')).toBe(true);
		expect(isServerDecodableAudio('audio/x-pn-wav')).toBe(true);
	});

	it('returns true for MP3 MIME types', () => {
		expect(isServerDecodableAudio('audio/mp3')).toBe(true);
		expect(isServerDecodableAudio('audio/mpeg')).toBe(true);
	});

	it('returns false for other audio MIME types', () => {
		expect(isServerDecodableAudio('audio/ogg')).toBe(false);
		expect(isServerDecodableAudio('audio/webm')).toBe(false);
		expect(isServerDecodableAudio('audio/mp4')).toBe(false);
	});

	it('handles case insensitive and whitespace trimming', () => {
		expect(isServerDecodableAudio('  AUDIO/WAV  ')).toBe(true);
		expect(isServerDecodableAudio('Audio/Mpeg')).toBe(true);
	});

	it('returns false for empty or invalid input', () => {
		expect(isServerDecodableAudio('')).toBe(false);
		expect(isServerDecodableAudio('not-a-mime-type')).toBe(false);
	});
});

describe('getAudioInputFormat', () => {
	it('returns WAV format for WAV MIME types', () => {
		expect(getAudioInputFormat('audio/wav')).toBe('wav');
		expect(getAudioInputFormat('audio/wave')).toBe('wav');
		expect(getAudioInputFormat('audio/x-wav')).toBe('wav');
	});

	it('returns MP3 format for MP3 MIME types', () => {
		expect(getAudioInputFormat('audio/mp3')).toBe('mp3');
		expect(getAudioInputFormat('audio/mpeg')).toBe('mp3');
	});

	it('returns MP3 format for other audio types (default)', () => {
		expect(getAudioInputFormat('audio/ogg')).toBe('mp3');
		expect(getAudioInputFormat('audio/webm')).toBe('mp3');
		expect(getAudioInputFormat('audio/mp4')).toBe('mp3');
	});

	it('handles case insensitive and whitespace trimming', () => {
		expect(getAudioInputFormat('  AUDIO/WAV  ')).toBe('wav');
		expect(getAudioInputFormat('Audio/Mpeg')).toBe('mp3');
	});
});