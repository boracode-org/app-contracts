# Synthetic browser identity profile

An app can opt in by adding `"browserIdentity": "loopback_oidc_v1"` to its
synthetic release policy. PAC requires a compiled product view and query plan,
exports the profile in the generated manifest, and copies the runtime adapter.
Without this profile and an explicit runtime `PAC_LOOPBACK_OIDC` binding, the
generated app remains on its existing fixture credential path.

The operator's test-only config supplies a dedicated issuer origin
`http://127.0.0.2:<port>`, client audience, pinned RSA public JWK and key ID, and
a map from each distinct provider subject to a PAC actor (`id`, `tenant`, `role`).
The generated application runs on `127.0.0.1`, so browser cookies do not cross to the
issuer. Private key material belongs only to the synthetic issuer. The app resolves
an authorization code server-side, requires one-time state and S256 PKCE, and
checks issuer, audience, signature, nonce, and token time bounds. An ID token
never becomes an API credential. The host sets an HttpOnly browser session cookie
after successful verification and invalidates the old session. Only generated
HTML routes and configured generated record routes can be callback destinations.
Browser POSTs require the exact app Origin. The same PAC actor resolver is used
by query/command/stream handlers; user-supplied claims are not PAC permissions.

This is not a production OIDC profile. It assumes an isolated loopback sandbox,
uses a pinned key instead of provider discovery/key rotation, and has finite
in-memory transactions and sessions that fail closed after restart. Production
needs TLS and Secure cookies, a reviewed provider/library binding, rate and
traffic controls, session backing and observability, and independent release
qualification. It does not change agent/MCP credentials or prove their parity.
