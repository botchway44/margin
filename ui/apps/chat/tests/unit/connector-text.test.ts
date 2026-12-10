import { GOOGLE_CLIENT_STEPS, SAVED_LINE } from '#lib/utils/connector-text.ts';
import { describe, expect, it } from 'vitest';

describe('GOOGLE_CLIENT_STEPS', () => {
	it('has exactly 5 steps', () => {
		expect(GOOGLE_CLIENT_STEPS).toHaveLength(5);
	});

	it('step 1 mentions console.cloud.google.com', () => {
		expect(GOOGLE_CLIENT_STEPS[0]).toBe('Create a project at console.cloud.google.com');
	});

	it('step 2 mentions Gmail API and Google Calendar API', () => {
		expect(GOOGLE_CLIENT_STEPS[1]).toBe(
			'Enable the Gmail API and the Google Calendar API'
		);
	});

	it('step 3 mentions OAuth consent screen and test user', () => {
		expect(GOOGLE_CLIENT_STEPS[2]).toBe(
			'OAuth consent screen: External, add yourself as a test user'
		);
	});

	it('step 4 mentions Desktop app type', () => {
		expect(GOOGLE_CLIENT_STEPS[3]).toBe("Create an OAuth client of type 'Desktop app'");
	});

	it('step 5 mentions Download JSON and upload', () => {
		expect(GOOGLE_CLIENT_STEPS[4]).toBe('Download JSON, then upload that file here');
	});

	it('all steps are non-empty strings', () => {
		for (const step of GOOGLE_CLIENT_STEPS) {
			expect(typeof step).toBe('string');
			expect(step.length).toBeGreaterThan(0);
		}
	});
});

describe('SAVED_LINE', () => {
	it('is a non-empty string', () => {
		expect(typeof SAVED_LINE).toBe('string');
		expect(SAVED_LINE.length).toBeGreaterThan(0);
	});

	it('mentions "Saved on this computer"', () => {
		expect(SAVED_LINE).toContain('Saved on this computer');
	});

	it('mentions "never sent anywhere else"', () => {
		expect(SAVED_LINE).toContain('never sent anywhere else');
	});

	it('has the exact expected value', () => {
		expect(SAVED_LINE).toBe(
			'Saved on this computer. Connectors you add are kept here and are never sent anywhere else.'
		);
	});
});
