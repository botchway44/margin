/** Words of the Pins pages (P5), in one place: a row says one short line, never an id (the shape is the icon, and the words are always beside it). */
import type { PinRecord } from '#lib/services/pins-page.service.ts';
import { whenText } from '#lib/utils/memory-page.ts';

/** Who made the pin. */
export const pinKindWords = (kind: PinRecord['kind']): string =>
	kind === 'hand' ? 'You pinned' : 'Pinned as we went';

/** Where the words came from, in plain words. */
export function pinFromWords(pin: Pick<PinRecord, 'from' | 'tool'>): string {
	switch (pin.from) {
		case 'you':
			return 'your words';
		case 'assistant':
			return 'an answer';
		case 'tool':
			return pin.tool ? `a tool result (${pin.tool})` : 'a tool result';
		case 'run':
			return 'a run';
		case 'web':
			return 'a web page';
	}
}

/** The one line under a pin: who, where from (only when it is not the person's own words), edited, and when. */
export function pinSourceLine(
	pin: Pick<PinRecord, 'edited' | 'from' | 'kind' | 'legacy' | 't' | 'tool'>
): string {
	if (pin.legacy && pin.t === 0) return `${pinKindWords(pin.kind)} · before pins kept links`;

	return [
		pinKindWords(pin.kind),
		pin.from === 'you' ? '' : `from ${pinFromWords(pin)}`,
		pin.edited ? 'edited' : '',
		whenText(pin.t)
	]
		.filter(Boolean)
		.join(' · ');
}

/** "12 of 30": how full the list is. */
export const pinCountLine = (active: number, max: number): string => `${active} of ${max}`;

export const olderPinsLine = (count: number): string => `Older pins (${count})`;
