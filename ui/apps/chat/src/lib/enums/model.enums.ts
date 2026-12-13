export { ModelCapability, ModelDraftSidecar, ModelModality } from '@ggml-org/llama-ui/models';

/**
 * Non-draft sidecar file types. A sidecar is any auxiliary GGUF file
 * accompanying the main model weights.
 */
export enum ModelAuxSidecar {
	/** Importance-matrix data used to build imatrix quants; not loaded at serve time. */
	IMATRIX = 'imatrix',
	/** Multimodal projector: unlocks vision and/or audio input modalities. */
	MMPROJ = 'mmproj'
}

/**
 * Why an in-flight download is being stopped, so the terminal `download_failed` feed
 * event can be attributed: a user pause (resumable) or a user cancel (discard).
 */
export enum ModelDownloadStopRequest {
	CANCEL = 'cancel',
	PAUSE = 'pause'
}

/**
 * Destructive download action the user is asked to confirm: stop and discard an
 * in-flight download, or delete an already-downloaded model from disk. Both
 * resolve through the same store removal call, differing only in the copy.
 */
export enum ModelDownloadConfirmAction {
	CANCEL = 'cancel',
	DELETE = 'delete'
}

