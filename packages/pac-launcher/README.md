# PAC Launcher

Use Node 24+. This is an agent-first CLI and the runtime shared by the desktop launcher. Commands return JSON. Connect chooses a catalog, catalog shows exact versions and digests, and install verifies and saves the declarative packet. It does not execute a model or grant permissions. An explicitly selected, built-in handler can run offline after install.

```sh
node packages/pac-launcher/cli.mjs serve
# In another terminal:
node packages/pac-launcher/cli.mjs connect http://127.0.0.1:4316
node packages/pac-launcher/cli.mjs catalog
node packages/pac-launcher/cli.mjs install unit-converter@0.1.0 <sha256-from-catalog>
node packages/pac-launcher/cli.mjs installed
node packages/pac-launcher/cli.mjs run unit-converter@0.1.0 1.125
node --test packages/pac-launcher/test.mjs
```

Set PAC_HOME to choose the CLI inventory location. A catalog may also be served as static files under a project path: `node packages/pac-launcher/export.mjs dist` adds the protocol layout. The reference fixtures are a unit conversion app and a deterministic text agent; neither requires inference. Hosted providers, third-party executable packages and unattended work are outside this profile.
