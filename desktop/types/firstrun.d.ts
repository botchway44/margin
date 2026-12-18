// What preload.js gives the first-run page (and only that page), and the globals the page's own scripts share: desktop/firstrun/firstrun.js reads them.
interface FirstRunBridge {
	state(): Promise<object>;
	start(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	pause(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	resume(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	cancel(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	skip(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	pickFile(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	checkAgain(arg?: string): Promise<{ ok: boolean; error?: string } | null>;
	go(action: 'canLeave'): Promise<boolean | null>; // the one action that answers yes or no (bridge.js)
	go(action: string, arg?: string): Promise<{ ok: boolean; error?: string } | null>;
}

interface Window {
	desktop?: { firstrun?: FirstRunBridge };
}

/** What copy.js draws from a machine answer: see desktop/firstrun/copy.js. */
interface FirstRunControl { label: string; act: string; arg?: string; primary?: boolean; disabled?: boolean; line?: string; danger?: boolean; confirm?: boolean; testid?: string }
interface FirstRunView {
	title: string;
	card: { label: string; line: string } | null;
	lines: { text: string; tone: string }[];
	buttons: FirstRunControl[];
	rows: FirstRunControl[];
	bar: { value: number; text: string } | null;
	dot: string;
	dotLabel: string;
}

declare var FirstRunCopy: { view(state: object, opts?: { confirmCancel?: boolean }): FirstRunView; gb(bytes: number, whole?: boolean): string; size(bytes: number): string; rate(bytesPerSecond: number): string; timeLeft(seconds: number | null): string };
/** Test hooks (firstrun.js): draw a given machine answer, and stop the page asking the bridge again. */
declare var firstrunRender: (state: object) => void;
declare var firstrunFreeze: boolean | undefined;
