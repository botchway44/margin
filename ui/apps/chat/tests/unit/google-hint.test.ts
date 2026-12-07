import { describe, expect, it } from 'vitest';
import { googleHintText, scheduleGoogleGuard } from '#lib/utils/google-tool.ts';
import { withLearningNotes } from '#lib/services/chat.service.ts';
import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';

const emails = ['a@gmail.com', 'b@work.org'];

describe('googleHintText', () => {
	it('lists every connected email and the rule to call the tools first', () => {
		const text = googleHintText(emails);

		for (const e of emails) expect(text).toContain(e);

		expect(text).toContain('google_accounts');
		expect(text).toContain('googleAccounts');
		expect(text.split(/\s+/).length).toBeLessThan(90);
	});
	it('is empty with no account, and when Google tools are off', () => {
		expect(googleHintText([])).toBe('');
		expect(googleHintText(emails, false)).toBe('');
	});
});

describe('the hint in a request', () => {
	const chat = [{ role: MessageRole.USER, content: 'check my email' }] as ApiChatMessageData[];

	it('goes in the system message of the request, once, and not into the saved messages', () => {
		const hint = googleHintText(emails);
		const out = withLearningNotes(chat, '', hint);

		expect(out[0].role).toBe(MessageRole.SYSTEM);
		expect(String(out[0].content)).toContain('a@gmail.com');
		expect(chat).toHaveLength(1);
		expect(chat[0].content).toBe('check my email');
		expect(withLearningNotes(out, '', hint)).toBe(out);
	});
	it('adds nothing without accounts', () => {
		expect(withLearningNotes(chat, '', '').some((m) => String(m.content).includes('Connected Google'))).toBe(false);
	});
});

describe('scheduleGoogleGuard', () => {
	const mail = { name: 'Email check every 2 hours', prompt: 'Read my inbox and summarise', schedule: 'every 2h' };

	it('blocks a mail-like job with no accounts when accounts are connected, naming them', () => {
		const err = scheduleGoogleGuard('schedule_create', { ...mail, googleAccounts: [] }, emails);

		expect(err).toContain('googleAccounts');
		expect(err).toContain('a@gmail.com');
		expect(err).toContain('b@work.org');
		expect(scheduleGoogleGuard('schedule_create', mail, emails)).not.toBeNull();
		expect(scheduleGoogleGuard('schedule_update', { id: 'j-1', googleAccounts: [], prompt: 'check gmail' }, emails)).not.toBeNull();
	});
	it('allows it when googleAccounts is set', () => {
		expect(scheduleGoogleGuard('schedule_create', { ...mail, googleAccounts: ['a@gmail.com'] }, emails)).toBeNull();
	});
	it('allows other jobs, no connected accounts, and other tools', () => {
		expect(scheduleGoogleGuard('schedule_create', { name: 'Headlines', prompt: 'read the news', schedule: 'every 1d' }, emails)).toBeNull();
		expect(scheduleGoogleGuard('schedule_create', mail, [])).toBeNull();
		expect(scheduleGoogleGuard('schedule_list', {}, emails)).toBeNull();
		expect(scheduleGoogleGuard('schedule_update', { id: 'j-1', enabled: false }, emails)).toBeNull();
	});
});
