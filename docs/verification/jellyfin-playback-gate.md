# Jellyfin reference: first acceptance gate

**Status:** source-mapped test design. No PAC output or upstream playback run is claimed. Streaming catalog, navigation, permissions, accessibility, browsing, subtitles, offline behavior and supported device profiles remain part of the full reference program, not part of this gate alone.

## Inputs and intent

- Pin [server source](https://github.com/jellyfin/jellyfin/tree/83d0d0e7f76e23e2e085c8ff67d28b772d35967d) and [web release v12.4](https://github.com/jellyfin/jellyfin-web/releases/tag/v12.4). Record the resolved web commit and exact runnable server/web artifacts before comparing performance with upstream.
- Model [playback negotiation](https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/Jellyfin.Api/Controllers/MediaInfoController.cs#L65-L163) separately from [session start, progress and stop](https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/Jellyfin.Api/Controllers/PlaystateController.cs#L195-L259). Client-supplied mode is not evidence of transcoding. Bind viewer identity and media scope on the server. Use integer milliseconds at the PAC boundary, with an explicitly tested unit conversion if an upstream adapter uses ticks.
- Reuse typed commands, queries and scoping. Add shared media negotiation/playback support only where the contract cannot express the existing behavior. The reference app inputs are contracts and original synthetic media fixtures, not handwritten screen or backend source.

## Independent acceptance

| Case | Observable pass condition |
| --- | --- |
| Direct playback | Generated player shows a presented frame from the expected synthetic asset, with the direct delivery path and no transcoder process. |
| Forced transcode | Deliberately incompatible source plays a presented frame. Media probe and adapter records demonstrate real transformation to the declared output format; relabeling a URL does not count. |
| Durable same-profile resume | Viewer A moves to a known point, commits an explicit checkpoint and closes the first session. Restart the authority, open in a separate browser context under A, and start within 1 second of the saved offset. Assert a presented frame near that offset, not just a text label or property set. |
| Isolation and stale state | Viewer B cannot see or mutate A's checkpoint. A legitimate backward seek can be saved; an older session or duplicate progress packet cannot overwrite it. A denied media request does not allocate a transcoder or start playback. |
| User experience | Keyboard controls work, and loading, failed playback, and resume state are visible at narrow and desktop viewports. An ended or abandoned session does not leave an active media process. |

Use two original deterministic clips with distinct visual markers. Derive the expected result independently of PAC's generator. Include a passing baseline and planted negative controls for mock-only frames, profile leakage and stale checkpoint overwrite. Use separate contexts for the first device, second device, and different profile.

## Predeclared performance gate

On pinned single-process loopback Chromium with CPU software transcode, use 20 cold runs per delivery mode, 20 warm resume runs, and retain individual outcomes. Provisional targets: p95 click-to-first-presented-frame ≤3 s direct and ≤8 s transcode; p95 warm resume-to-first-presented-frame ≤3 s; zero incorrect offsets or scope violations. Record source/output codecs, dimensions, CPU model, runtime versions, per-run failures and peak RSS. Treat an abbreviated run as a smoke test, not a performance pass. The initial bounded implementation may establish functional acceptance before this full performance run.
