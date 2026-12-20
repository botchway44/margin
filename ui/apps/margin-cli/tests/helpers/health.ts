// The ONE place the body of the real store's GET /health is written for the fakes. It must equal the shape store/tests/server/test_health_shape.py holds the real
// store to (the consumer is `prove` in src/store-http.ts): `started` is an ISO time STRING, not a number.
export const HEALTH_BODY = { build: "test-build", ok: true, started: "2026-12-20T19:35:43Z" };
