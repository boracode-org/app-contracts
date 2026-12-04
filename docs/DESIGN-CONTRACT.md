# PAC design contract · pac.design/v1 preview

Portable App Contracts covers the whole app: behavior and interfaces, data and execution authority, design and presentation, agent integration, and conformance evidence. Each concern has independently versioned profiles. An app can run headless without subscribing to a design or agent profile.

## Authoring boundary

- The app contract owns behavior and action authorization.
- An optional [DESIGN.md](https://github.com/google-labs-code/design.md/tree/0.4.0) owns design tokens and rationale. The first compiler profile uses checked-in files, not model-produced Markdown at runtime.
- A renderer maps semantic UI roles to native controls. The lab currently previews two themes in React DOM; this is not a claim of runtime theming parity for A2UI, OpenUI, json-render, or native renderers.
- DTCG is a reusable token export, not a required rendering runtime. The adapter may be replaced without changing the app's behavior.

## Compile

```sh
npm ci --prefix packages/pac-compiler --ignore-scripts
node packages/pac-compiler/cli.mjs --example out-paper --design packages/pac-compiler/design-examples/paper/DESIGN.md
node --test packages/pac-compiler/test.mjs
```

The optional flag adds `pac.theme.json` and `design.tokens.json` to a new output directory. With no flag, the original artifacts are unchanged. PAC runs the pinned upstream parser and linter first, rejects its errors plus contrast and ignored-token findings, and refuses unsupported top-level fields. It checks opaque foreground/background pairs for the panel and primary button at 4.5:1 and restricts preview dimensions. A rejected design writes nothing. It does not fetch external design references. This does not certify WCAG compliance, typography parity, motion, responsive behavior, or all possible token combinations.

The lab builds two reference packs from source, and ships only the resolved preview values and source hashes to the browser. Swapping themes changes the preview, not the action or state. The preview's button only increments a local counter.

## Agent qualification

Next, evaluate role selection on held-out briefs with two distinct design systems. Give the agent the approved token IDs and a short rationale, not access to raw CSS or action permissions. Score role, state distinction, and action alignment against an independent oracle; render both palettes and check keyboard focus, contrast, and clipping. Report workflow accuracy separately from design adherence. Do not treat passing the linter as evidence of model understanding.
