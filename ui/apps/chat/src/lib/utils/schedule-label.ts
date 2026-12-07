/** The mark a scheduled job's row carries when it uses the person's signed-in browser (Home and Settings > Scheduled tasks). */
export function signedInMark(job: { signedIn?: boolean }): string {
	return job.signedIn === true ? ' · signed-in browser' : '';
}
