// The canned /props the rig answers (support/rig.mjs mockServer): the shape llama-server answers in ROUTER mode (--models-dir, no -m),
// as of llama-server 1.1.0 (build 12774). The app reads role, model_path, model_alias and default_generation_settings.n_ctx from it.
// test/rig-props.test.js pins the key set, and compares it to a real throwaway llama-server when one is installed.
export const ROUTER_PROPS = {
	role: 'router',
	max_instances: 4,
	models_autoload: true,
	model_alias: 'llama-server',
	model_path: 'none',
	default_generation_settings: { params: null, n_ctx: 0 },
	ui_settings: {},
	build_info: 'b12774-mock',
	cors_proxy_enabled: false,
	ui_agent: false
};
