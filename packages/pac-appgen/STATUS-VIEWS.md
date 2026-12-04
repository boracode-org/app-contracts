# Buyer and submitter status views from App Contracts

An existing deferred create view can add an opt-in projection under `action.followup.tracking` in its pinned `pac.view-profile/v1` leaf. It generates a visible status inside the existing receipt and a separate owner-scoped history. Both flow through the original typed query and host policy; a browser never claims its own owner, role or tenant.

## Authoring

- `state` is the alias of the direct typed field changed by this exact deferred command. It cannot point to unrelated data, even if that other projection also contains text.
- `states` must describe the exact pending value and every terminal state, with no invented or missing state. Each state provides `label`, explanatory `copy` and a text-and-icon supported semantic `tone`. Pending must have pending tone; terminal values may be positive, negative, or neutral. A label is presentation only; it cannot change state or unlock a transition.
- `history` declares the title, intro, refresh/empty/loading/error/fallback labels, a readable record title alias and bounded page size. Record facts come from the same allowed fields as the created receipt. The UI displays only the authorized page. Server count and page use the existing row and tenant restrictions, before pagination.
- The shared React renderer is unchanged between authorings. The [order](status-fixtures/catalog.tracking.json) and [CRM reviews](status-fixtures/crm.tracking.json) use different UX language and state meanings on the same implementation.

## Behavior and boundary

Creation first shows the trusted pending readback after HTTP 202. The user may use **Check status** in the receipt or owned history after a decision; exact names are in the contract. The current persisted status and the existing product collection refresh on that action. Pending, confirmed and declined are visibly distinct, with no assumption that submitting a request confirms it. A stored quantity is labeled **Units requested** even after declining; actual available stock is refreshed from the authorized product query.

The history is available following reconnect and reauthentication. It is not stored client-side. Refresh keeps button focus, explicit history paging moves focus to its heading, and the layout works with reduced motion. Previous asynchronous responses are ignored. A missing record, empty page, and fetch failure are not taken as evidence of a terminal decision. The normal generated backend still controls scope and resolution. These additions do not create an owner selector or local approval route.

The current experience uses explicit checks instead of automatic polling or notifications. It does not provide a reviewer screen: an operator must use the existing, separately scoped synthetic worker API. Production identities, payments and fulfilment, real traffic, full eShop or CRM completeness, and new formal proof are not claimed. This is strictly presentation of the deferred transition already verified in the backend.

## Reproduce

    PAC_CHROME=/path/to/chrome-headless-shell \
      PAC_PLAYWRIGHT=/path/to/playwright-core/index.mjs \
      PAC_STATUS_SCREENS=/optional/existing/screens-folder \
      node --test packages/pac-appgen/status-view.test.mjs

The independent cases use normal appgen, genuine loopback applications and previously empty SQLite stores. They cover actual browser-visible desktop and phone outcomes, keyboard/focus, persisted owned status after relogin, a second owner whose history is empty, exact stock visible after decline, no layout overflow, no network request outside loopback, rejected compile-time projections, late state responses, failure/retry, and paging through two independently created records.
