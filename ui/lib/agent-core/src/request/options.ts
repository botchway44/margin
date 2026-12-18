/* The call's options from the saved settings: the sampling fields, the system message flags and the thinking choice. The app reads the settings
   store (and the model's own limits) and passes them in; the CLI passes the prefs file as it finds it. */

import { REASONING_EFFORT_TOKENS } from '../constants/reasoning.js';
import { ReasoningEffort } from '../enums.js';
import type { ChatBodyOptions } from './types.js';

/** One saved setting as the settings file keeps it: text, a number, a switch, or nothing. */
export type SettingValue = string | number | boolean | object | null | undefined;

/** The settings as saved: key to value. */
export type SavedSettings = Readonly<Record<string, SettingValue>>;

/** What decides the thinking fields: the effort the person (or the model's default) chose, and the levels the model's chat template honors itself. */
export interface ThinkingChoice {
	/** A `ReasoningEffort` value; `default` sends nothing. */
	effort: string;
	/** The levels the chat template honors as `reasoning_effort`; any other level goes as a token budget. */
	templateLevels: readonly string[];
}

/** The numeric settings, in the order they have always been read. Each goes as a number when it has a value. */
type NumberKey =
	| 'temperature'
	| 'max_tokens'
	| 'dynatemp_range'
	| 'dynatemp_exponent'
	| 'top_k'
	| 'top_p'
	| 'min_p'
	| 'xtc_probability'
	| 'xtc_threshold'
	| 'typ_p'
	| 'repeat_last_n'
	| 'repeat_penalty'
	| 'presence_penalty'
	| 'frequency_penalty'
	| 'dry_multiplier'
	| 'dry_base'
	| 'dry_allowed_length'
	| 'dry_penalty_last_n';

const NUMBER_KEYS: readonly NumberKey[] = [
	'temperature',
	'max_tokens',
	'dynatemp_range',
	'dynatemp_exponent',
	'top_k',
	'top_p',
	'min_p',
	'xtc_probability',
	'xtc_threshold',
	'typ_p',
	'repeat_last_n',
	'repeat_penalty',
	'presence_penalty',
	'frequency_penalty',
	'dry_multiplier',
	'dry_base',
	'dry_allowed_length',
	'dry_penalty_last_n'
];

const hasValue = (value: SettingValue): boolean => value !== undefined && value !== null && value !== '';

function isStringList(value: object): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * The thinking fields of a call. An explicit choice overrides the server default (`default` sends nothing): a level the chat template honors
 * goes as it is, the others as a token budget.
 */
export function thinkingOptions(choice: ThinkingChoice): Pick<ChatBodyOptions, 'enableThinking' | 'reasoningEffort' | 'thinkingBudgetTokens'> {
	const options: Pick<ChatBodyOptions, 'enableThinking' | 'reasoningEffort' | 'thinkingBudgetTokens'> = {};
	const budgetTokens = REASONING_EFFORT_TOKENS[choice.effort];

	if (choice.effort !== ReasoningEffort.DEFAULT) options.enableThinking = choice.effort !== ReasoningEffort.OFF;

	if (choice.templateLevels.includes(choice.effort)) options.reasoningEffort = choice.effort;
	else if (budgetTokens >= 0) options.thinkingBudgetTokens = budgetTokens;

	return options;
}

/** The options of a call from the saved settings and the thinking choice. The system message is not here: the request builder's notes carry it. */
export function apiOptionsFromSettings(settings: SavedSettings, thinking: ThinkingChoice): ChatBodyOptions {
	const options: ChatBodyOptions = {};

	if (settings.disableReasoningParsing) options.disableReasoningParsing = true;

	if (settings.excludeReasoningFromContext) options.excludeReasoningFromContext = true;

	Object.assign(options, thinkingOptions(thinking));

	for (const key of NUMBER_KEYS) {
		const value = settings[key];

		if (hasValue(value)) options[key] = Number(value);
	}

	const samplers = settings.samplers;

	if (typeof samplers === 'string' && samplers) options.samplers = samplers;
	else if (samplers && typeof samplers === 'object' && isStringList(samplers)) options.samplers = samplers;

	if (typeof settings.backend_sampling === 'boolean') options.backend_sampling = settings.backend_sampling;

	if (typeof settings.customJson === 'string' && settings.customJson) options.custom = settings.customJson;

	return options;
}
