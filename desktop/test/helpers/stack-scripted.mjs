// Same as stack.mjs, with a loaded fake model listed so a spec that scripts the model's answers can send a message.
//   import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted.mjs';
import './fake-model-flag.mjs';

export * from './stack.mjs';
