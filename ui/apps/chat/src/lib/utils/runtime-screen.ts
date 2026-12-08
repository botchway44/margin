/**
 * Which screen of the engine setup to show. One question per screen: why it is needed, then what it will download and
 * the button that agrees, then progress, then the result. The screen comes from the store's state; `step` is only
 * where the person is in the two questions before an install, or on the remove question.
 */
import type { RuntimeProgress, RuntimeStatus } from '#lib/services/runtime.service.ts';

export type RuntimeStep = 'why' | 'size' | 'remove';
export type RuntimeScreen = 'loading' | 'error' | 'checking' | 'why' | 'size' | 'installing' | 'install-failed' | 'unsafe' | 'missing' | 'ready' | 'remove';

export function screenFor(status: RuntimeStatus | null, failed: boolean, step: RuntimeStep): RuntimeScreen {
	if (!status) return failed ? 'error' : 'loading';

	switch (status.state) {
		case 'installing':
			return 'installing';
		case 'starting':
			return 'checking';
		case 'ready':
			return step === 'remove' && status.managed.installed ? 'remove' : 'ready';
		case 'failed-selftest':
			return step === 'size' && status.canInstall ? 'size' : 'unsafe';
		case 'not-found':
			return 'missing';
		case 'needs-install':
			if (status.error) return step === 'size' ? 'size' : 'install-failed';

			return step === 'size' ? 'size' : 'why';
	}
}

export function sizeLine(estimate: RuntimeStatus['estimate']): string {
	const gb = Math.max(1, Math.round(estimate.downloadMB / 1000));

	return `About ${gb} GB to download and about ${estimate.diskGB} GB of disk. Around ${estimate.minutes} minutes on a good line.`;
}

export function progressPercent(progress: RuntimeProgress): number | null {
	return progress.fraction === null ? null : Math.round(progress.fraction * 100);
}

/** The chip on Home's "Container engine" row. */
export function runtimeRowStatus(status: RuntimeStatus | null): { text: string; tone?: 'attention' | 'quiet' | 'good' | 'bad' } {
	if (!status) return { text: 'Checking...' };

	switch (status.state) {
		case 'ready':
			return { text: status.engine?.name ?? 'Ready', tone: 'good' };
		case 'installing':
			return { text: 'Installing', tone: 'attention' };
		case 'starting':
			return { text: 'Checking...' };
		case 'failed-selftest':
			return { text: 'Not safe', tone: 'bad' };
		case 'needs-install':
			return { text: 'Set up', tone: 'attention' };
		case 'not-found':
			return { text: 'Not found' };
	}
}
