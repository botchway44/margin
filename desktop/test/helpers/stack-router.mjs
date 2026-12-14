// Same as stack-scripted.mjs, but llama-server keeps saying it is a ROUTER (/props role "router"), as it does when it serves a folder of models.
//   import { DATA, STORE, UI, UI_RE } from './helpers/stack-router.mjs';
import './router-flag.mjs';

export * from './stack-scripted.mjs';
