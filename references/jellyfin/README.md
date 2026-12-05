# Jellyfin-derived PAC playback reference

This is the first qualified playback workflow, not full Jellyfin or Netflix parity. The composed [App Contract](app.pac.json) and original [fixture recipe](fixtures/clips.json) generate the browser and host; neither application is hand patched. See the [source coverage ledger](REFERENCE-COVERAGE.md), [independent acceptance gate](../../docs/verification/jellyfin-playback-gate.md), and [browser evidence](../../evidence/pac-jellyfin-playback-v0.1.json).

## Reproduce

Use Node 24, FFmpeg and ffprobe with VP8/Opus and FFV1 support, plus Playwright Core and compatible Chromium. Install the repository and compiler packages from their lockfiles. Use a dedicated local work directory and no real media or production account.

    PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
    PAC_CHROME=/path/to/chromium \
    PAC_MEDIA_WORK=/path/to/existing/workdir \
    PAC_MEDIA_EVIDENCE=/path/to/existing/evidence-dir \
    node references/jellyfin/qualify.mjs

The harness generates both original clips, compiles the contract from scratch, starts the generated loopback host, and drives Chromium. It checks actual presented video frames and their fixture markers, byte-identical direct delivery, a distinct real FFmpeg rendition, a persisted checkpoint after restart in a separate browser context, and denial and stale-session controls.

## Library browsing and access

The authored catalog declares visible collections, the typed relation to each title, section filters, sort options, page size, and navigation labels. The generated page supports keyboard detail focus, paged browsing, and empty states. A hidden or missing library is excluded before result counts and queries reach the browser or playback adapter. The role fixture and same-tenant guard are not a general Jellyfin ACL implementation. See the [catalog evidence](../../evidence/pac-jellyfin-scoped-catalog-v0.1.json).

    node --test references/jellyfin/catalog-navigation.test.mjs

## Resume presentation

Keep the player hidden until a frame near the saved position is presented. The [repeat-run evidence](../../evidence/pac-jellyfin-resume-reliability-v0.1.json) records three first-frame failures in the initial release and 20 passing runs after the shared-player fix. Timing is for synthetic loopback use only.

## Alternate audio and timed captions

The authored media profile can bind role-scoped audio and timed-text track IDs for a title. Native generated controls select them before starting or reopening playback, and the chosen tracks persist with the viewer scope after restart. A multitrack source emits one authorized output audio track, never the raw multitrack file. Only the selected WebVTT sidecar is served under the existing playback grant. See the [independent gate](TRACKS-ACCEPTANCE.md) and [Chromium and tone-probe evidence](../../evidence/pac-jellyfin-track-selection-v0.1.json).

    node --test references/jellyfin/track-contract.test.mjs

## Limits

This is a bounded local playback profile: short admitted synthetic clips, SQLite checkpoints, fixture identities, and prebuffered CPU transcoding, not production adaptive streaming. No stock Jellyfin runtime comparison, native device qualification, HLS, DRM, production identity, or p95 performance is claimed. The input size override is scoped to this authored fixture profile. No full reference or new formal verification claim.
