function pad2(value: number): string {
	return String(value).padStart(2, '0');
}

/** ISO 8601 in local time, e.g. `2026-08-17T14:05:09+02:00` */
export function formatLocalIso(date: Date): string {
	// getTimezoneOffset() counts minutes behind UTC, ISO 8601 counts them ahead
	const offset = -date.getTimezoneOffset();
	const sign = offset < 0 ? '-' : '+';
	const absOffset = Math.abs(offset);
	const day = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
	const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;

	return `${day}T${time}${sign}${pad2(Math.floor(absOffset / 60))}:${pad2(absOffset % 60)}`;
}
