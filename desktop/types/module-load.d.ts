// Node's loader hook is not in its typings. test-mode.js wraps it (to hand the app a quiet 'electron'), so its shape is declared here.
declare module 'node:module' {
	namespace Module {
		function _load(request: string, parent: object | null, isMain: boolean): object;
	}
}
