import { afterEach, describe, expect, it, vi } from 'vitest';
import { approve } from '../../src/lib/components/app/scheduled/ScheduledJobActions.ts';
import type { JobRow } from '#lib/utils/schedule-tool.ts';

const job = { id: 'j-1', name: 'Morning inbox' } as JobRow;
const KEY_NOTE = "This computer's approval key changed, so approvals made before do not count.";

function desktop(answer: object): void {
	vi.stubGlobal('window', { desktop: { schedule: { run: vi.fn(async () => answer) } } });
}

afterEach(() => vi.unstubAllGlobals());

describe('approving when the approval key changed', () => {
	it('shows the plain reason, not just "Not approved."', async () => {
		desktop({ cancelled: true, error: KEY_NOTE, keyChanged: true, ok: false });

		expect(await approve(job)).toMatchObject({ isError: false, message: KEY_NOTE });
	});

	it('a plain cancel of the approval dialog still says "Not approved."', async () => {
		desktop({ cancelled: true, ok: false });

		expect(await approve(job)).toMatchObject({ isError: false, message: 'Not approved.' });
	});
});
