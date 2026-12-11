// What preload.js gives the first-run page (and only that page): desktop/firstrun/firstrun.js reads it.
interface Window {
	desktop?: { firstrun?: { state(): Promise<object> } };
}
