# Llama Hugging Face

`@ggml-org/llama-huggingface` gives an app that runs in the browser, with no server of its own, a Hugging Face account: signing in, and sharing a conversation to a dataset as an [agent trace](https://huggingface.co/docs/hub/agent-traces). It knows no app: the app says who it is, hands over what to share, and decides where the components show.

| Entry | What it holds |
| --- | --- |
| `@ggml-org/llama-huggingface` | Plain TypeScript, no dependencies: "Sign in with Hugging Face" (OAuth with PKCE and dynamic client registration, `HfOAuthSignIn`) and the Hub calls (`whoAmI`, `listDatasets`, `uploadTrace`) |
| `@ggml-org/llama-huggingface/svelte` | The account as Svelte state (`HfAccount`) and its components, built on `@ggml-org/llama-ui`: `HfAccountPanel`, `HfShareDialog`, `HfLogo` |

## Use

```ts
import { HfAccount } from '@ggml-org/llama-huggingface/svelte';

export const account = new HfAccount({
	callbackUrl: () => new URL('/', window.location.origin).href,
	clientName: 'My app',
	defaultDatasetName: 'my-app-traces',
	logoUrl: 'https://example.com/my-app.png', // optional
	requiredScope: 'contribute-repos',
	scopes: ['openid', 'profile', 'contribute-repos'],
	storagePrefix: 'my-app'
});

// on every page load: finishes a sign-in when Hugging Face sent the browser back
const outcome = await account.completeSignInFromLocation();
if (outcome?.closeWindow) window.close();
```

```svelte
<script lang="ts">
	import { HfAccountPanel, HfShareDialog } from '@ggml-org/llama-huggingface/svelte';
</script>

<HfAccountPanel {account} />

<HfShareDialog
	bind:open
	{account}
	buildTrace={async (scope, includeAttachments) => ({
		commitMessage: 'Add trace: my chat',
		content: jsonl, // Session Traces Format, one JSON object per line
		path: 'my-chat.jsonl',
		preview: [{ role: 'user', text: 'What is Rust?' }] // optional
	})}
	onCopyLink={(url) => navigator.clipboard.writeText(url)}
	scopes={[{ id: 'all', label: 'Whole conversation', detail: '12 messages' }]}
	subject={'"My chat"'}
/>
```

- The share dialog offers the datasets a share can go to as tiles, and a tile to create one. A pasted access token reaches every dataset of the account; a Hugging Face sign-in reaches only the ones the app created (`HfAccount.writableDatasets`). With none, the dialog asks for a new name.
- A sign-in opens the authorization page in a popup, or the tab when the popup is blocked. The app registers itself for its own origin on first use, so it works from any host and port.
- The sign-in and pasted token are kept in `localStorage` under the app's `storagePrefix`.
- With `contribute-repos`, a sign-in can write only to datasets the app created; a pasted token with write access is not limited that way.

## Development

No build step, not published yet: apps in this repo compile its sources, and the app that uses the components type-checks them.

```bash
npm install
npm run check
npm test
```
