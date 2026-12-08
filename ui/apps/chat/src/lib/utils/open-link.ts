/**
 * Where a margin:// link goes (desktop/deeplink.js builds them; a notification's click carries one). The page route is `#/open/<update>/<job>/<run>/<task>`, "-" for none.
 * Plain ids only: anything else is ignored, so a link from outside can only ever open one of the person's own items.
 */
const SAFE = /^[A-Za-z0-9._:-]{1,120}$/;

export type LinkTarget = { kind: 'update'; update: string; job: string; run: string; task: string } | { kind: 'home' };

/** The route's params (the page's `params`, or any record). */
type Params = Record<string, string | undefined>;

const plain = (params: Params, key: string): string => {
	const value = params[key] ?? '';

	return value !== '-' && SAFE.test(value) ? value : '';
};

export function linkTarget(params: Params): LinkTarget {
	const [update, job, run, task] = ['update', 'job', 'run', 'task'].map((key) => plain(params, key));

	return job || task ? { job, kind: 'update', run, task, update } : { kind: 'home' };
}
