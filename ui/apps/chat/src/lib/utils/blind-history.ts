import { type ApiChatMessageData, withoutImages } from '@margin/agent-core';

/**
 * A run's own history after a call to a model that cannot see: the pictures of the messages that call carried are gone from the history itself,
 * as they have always been (the body of a request never holds them for such a model). The run's size estimates, the mid-run compaction and the
 * window fit of the next call read this list, so they count what was really sent. The request builder in the agent core does not change the
 * messages it is given; this is the app's own step, taken after the call.
 */
export function dropSentImages(history: ApiChatMessageData[]): void {
	for (const message of history) {
		const [stripped] = withoutImages([message]);

		if (stripped !== message) message.content = stripped.content;
	}
}
