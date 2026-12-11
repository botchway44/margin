/** Returns `"<prefix> <project> ›"` when project is a non-empty string after trim, else prefix unchanged. */
export function parentPrefix(prefix: string, project: string | null | undefined): string {
	if (typeof project === 'string' && project.trim() !== '') {
		return `${prefix} ${project.trim()} ›`;
	}

	return prefix;
}
