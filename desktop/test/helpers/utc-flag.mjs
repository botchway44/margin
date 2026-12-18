// Imported first by a spec whose recorded text holds times (request-golden.mjs): the store and the app format them in the local time zone, so the stack
// runs in UTC and the same chat gives the same text on any machine. Set before helpers/stack.mjs starts the stack (the children inherit it).
process.env.TZ = 'UTC';
