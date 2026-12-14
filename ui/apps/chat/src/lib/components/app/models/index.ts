/**
 *
 * MODELS
 *
 * Components for showing the chat model. Margin runs one model at a time; the model button opens Models (/models),
 * whose pages are in ./installed. Integrates with modelsStore for the running model's name.
 *
 */

/** * **ModelBadge** - Model name display badge
 *
 * Compact badge showing current model name with package icon.
 * Only visible in single model mode. Supports tooltip and copy functionality.
 *
 * **Architecture:**
 * - Reads model name from modelsStore or prop
 * - Checks server mode from serverStore
 * - Uses BadgeInfo for consistent styling
 *
 * **Features:**
 * - Optional copy to clipboard button
 * - Optional tooltip with model details
 * - Click handler for model info dialog
 * - Only renders in model mode (not router)
 *
 * @example
 * ```svelte
 * <ModelBadge
 *   onclick={() => showModelInfo = true}
 *   showTooltip
 *   showCopyIcon
 * />
 * ```
 */
export { default as ModelBadge } from './ModelBadge.svelte';

/**
 * **ModelId** - Parsed model identifier display
 *
 * Displays a model ID with optional org name, parameter badges, quantization,
 * aliases, and tags. Supports raw mode to show the unprocessed model name.
 * Respects the user's `showRawModelNames` setting.
 */
export { default as ModelCapabilities } from './ModelCapabilities.svelte';
export { default as ModelContext } from './ModelContext.svelte';
export { default as ModelId } from './ModelId.svelte';
export { default as ModelAvatar } from './ModelAvatar.svelte';
export { default as ModelOrgAvatar } from './ModelOrgAvatar.svelte';

/** Capability and modality icon row, shared by every model-id surface. */
export { ModelCapabilityIcons } from '@ggml-org/llama-ui/models';

/** Draft sidecar badges, rendered as `+ [KIND] [QUANT]` per sidecar. */
export { ModelDraftSidecars } from '@ggml-org/llama-ui/models';

export * from './ModelsSelector';
