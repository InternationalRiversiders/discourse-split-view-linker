# Split View Linker

A Discourse theme component that pairs two visible tabs of the same Discourse
site as **controller** and **controlled** panes, then forwards clicks on
matching links from the controller to the controlled tab. Which links match is
controlled by a list of regular expressions; the default matches topic URLs.

It is designed for side-by-side tab layouts (Chrome's split view, two tiled
windows, etc.), where both tabs stay open and visible.

## Install

Requires Discourse **2026.5.0** or newer (the component imports
`discourse/ui-kit/d-button`, which moved to `ui-kit` during the 2026.5
cycle).

1. Zip the `discourse-split-view-linker` directory (or add it to a theme
   component repository).
2. In Discourse, go to **Admin → Customize → Themes → Install** and upload the
   zip (or install from the repository URL).
3. Add the component to the active theme.

The component is a theme component (`"component": true` in `about.json`). It has
one setting, `split_view_linker_forward_url_regexes`: a list of regular
expressions matched against the URL pathname. The default `^/t/` matches topic
URLs; on a subfolder install, prefix the base path (for example `^/forum/t/`).
Query strings and hashes are still forwarded, but they are not part of the
match. Each list item is one regex; use multiple items instead of
`|` alternation inside one. Enabling and disabling is handled by the theme's
normal toggle. It does not require a server-side plugin.

## Use

1. Open two tabs of the same Discourse site and make them visible side by side
   (for example, drag one tab next to the other in Chrome to create a split
   view).
2. In the tab that should act as the controller, click the `tower-cell` icon in
   the sidebar footer (`.sidebar-footer-actions`).
3. In the panel, click **Start pairing**. If exactly one other visible tab is
   running the component, that tab becomes the controlled pane automatically.
   Otherwise the tab broadcasts the request once per second and every other
   **visible** tab shows an overlay: **Pair** / **Cancel pairing request**.
4. When there are multiple visible tabs, click **Pair** in the tab that should
   become the controlled pane. The controller records the pair and starts
   forwarding matching link clicks.

After pairing:

- Click a link matching the configured patterns (topic links by default) in the
  controller; the controlled tab opens it.
- The controller stays on its current page (the click is not applied to the
  controller tab).
- The controlled tab can be navigated independently; the controller shows its
  current title in the panel.
- The controlled tab collapses its sidebar and shows a floating copy of the
  trigger at the bottom-left of `#main-outlet`. The controller keeps its
  sidebar, so its trigger stays in the sidebar footer; it gets a floating copy
  too if its sidebar is collapsed.
- If the controller is paired but the controlled tab is known offline, a matching
  link click is blocked with a notice; clicking the same link again cancels the
  pairing. A forwarded click that is not acknowledged within 300 ms is treated
  the same way: the controller never navigates itself.

## Behaviour details

- The trigger uses the `tower-cell` glyph by default. A paired controller keeps
  `tower-cell`; a paired controlled pane switches to `rss`. Both are green while
  the peer is online and turn red as soon as the peer is known to be offline
  (for example when the other tab is closed), so the icon always shows the
  current link state rather than just "paired". The component ships both glyphs
  in its own sprite (`assets/split-view-linker.svg`), because they are not part
  of Discourse's default icon subset.
- Pairing is **manual and target-side confirmed**: the second click happens
  inside the tab that will be controlled, so multiple visible pairs cannot be
  confused.
- When pairing succeeds, the panel closes automatically and no success toast is
  shown; the green trigger icon is the confirmation.
- When a controlled pane completes a pairing, it collapses its own sidebar for
  that tab (the user's stored sidebar preference is not changed; the
  `sidebar-hidden` key is never written). It collapses it again every time the
  controlled pane reloads. A floating copy of the trigger is shown at the
  bottom-left of `#main-outlet` while that tab's sidebar is collapsed; expanding
  the sidebar hides the floating copy, and the sidebar-footer button is used
  instead. Both buttons open the same panel.
- When pairing starts, the initiating tab broadcasts `discover` first and waits
  **100 ms**. Idle, unpaired, visible tabs reply with a targeted
  `discover-ack`. Exactly one available reply gets a targeted auto offer, so it
  pairs without an overlay. Otherwise the tab broadcasts the normal `offer`
  after the discovery window, and the overlay appears then. If the targeted
  auto offer is not accepted within **500 ms**, it falls back to the normal
  broadcast offer.
- Unpaired tabs do not broadcast periodically: they broadcast a startup
  `discover` (for duplicate-tab detection) and answer `discover`. Only paired
  tabs send periodic `presence`.
- Only tabs with `document.visibilityState === "visible"` render the overlay or
  accept. A background tab shows the overlay when it becomes visible if the
  offer is still being broadcast.
- An offer is broadcast every **1 second** and expires **1.2 seconds** after the
  last broadcast. Receiving `offer-end`, `offer-cancel`, or a `paired` result
  closes the overlay.
- If a tab already has a pairing and accepts another request, the overlay warns
  that the existing pairing will be disconnected (with different wording for a
  controller and a controlled pane). The old peer receives an `unpair` message.
- Clicking **Cancel pairing request** in the overlay sends `offer-cancel` to the
  initiating tab. The initiator stops broadcasting and shows
  `The pairing request was cancelled by "…"`.
- `Tab` id, role, pair id, and peer information are stored in `sessionStorage`,
  so a reload reconnects the pair instead of losing it. A `resume` handshake is
  exchanged after reload.
- If a tab is duplicated, `sessionStorage` is copied too; a basic tab-id
  collision check regenerates the duplicate's id and clears its copied pair.
- The controller intercepts same-origin link clicks whose URL pathname matches
  one of the regexes in `split_view_linker_forward_url_regexes`. The default `^/t/` matches topic URLs
  (prefix the base path on a subfolder install, for example `^/forum/t/`).
  Plain left clicks are forwarded; Ctrl/Cmd/Shift/middle clicks, links with a
  `target` other than `_self`, `download` links, `data-method` links, and
  same-route or in-page links keep their normal behaviour.
- The controlled pane validates the forwarded URL against the same regex list
  before routing it, so a crafted message cannot navigate it elsewhere.
- Paired tabs send a targeted `presence` heartbeat every second (the message
  carries `targetTabId` and `pairId`; other tabs ignore it). If no heartbeat is
  received for **3 seconds**, the peer is marked offline and the trigger turns
  red. If no heartbeat is received for **60 seconds**, the pairing is cancelled
  automatically and a notice is shown.
- Clicking the green linked status line in the panel sends a targeted
  `identify` message; the peer shows its own role icon (`tower-cell` for the
  controller, `rss` for the controlled pane) on a full-screen mask for one
  second. The line gets a pointer cursor; no explanatory text is shown.
- A foreground tab that is paired but whose peer is offline shows the
  no-response notice instead of navigating itself. A second click on the same
  link cancels the pairing. A missing navigation acknowledgement is treated as
  the peer being offline.

## Timing constants

| Constant | Value |
| --- | --- |
| Offer broadcast interval | 1000 ms |
| Offer validity after last broadcast | 1200 ms |
| Offer maximum duration | 60 s |
| Peer considered offline after no presence | 3 s |
| Pairing cancelled after no presence | 60 s |
| Resume retry window after reload | 5 s |
| Accept handshake timeout | 3 s |
| Discovery reply window | 100 ms |
| Auto-pair fallback to broadcast offer | 500 ms |
| Navigation acknowledgement timeout | 300 ms |
| Peer identity flash | 1 s |

## Browser support

- Uses `BroadcastChannel` when available, with a `localStorage` + `storage`
  event fallback.
- `sessionStorage` is used for reload continuity.
- The component only runs in a top-level browsing context. Iframes (for example
  embed mode) are ignored.

## Limitations

- Same origin only: two different hosts cannot pair.
- The theme component must be loaded in both tabs (both are Discourse pages of
  the same site).
- Pairing requests are same-origin browser messages; nothing is sent to the
  server.
- Forwarding applies to same-origin links whose URL matches the configured
  regexes; any other navigation stays in the tab where it was clicked. Matching
  is global, so a matching link in the header or sidebar is forwarded too.
- Because the compact list setting is stored pipe-separated, use multiple list
  items instead of `|` alternation inside a single regex.
- The component does not use a browser split-view API (there is no page-level
  API for that); it treats the two tabs as ordinary tabs and coordinates them
  with `BroadcastChannel`.
- A controller whose controlled tab is closed remains "paired but offline" for
  up to 60 seconds; the trigger and panel turn red, and **Disconnect** clears it
  immediately. After 60 seconds without a heartbeat the pairing is cancelled
  automatically. A quick reload resumes the pair before that deadline.

## Manual test checklist

1. Open two visible tabs; start pairing in tab A. Tab B pairs automatically
   without an overlay; both panels close and both triggers turn green.
2. Open a third visible tab, disconnect, then start pairing in A again; the
   other visible tabs show the overlay. Pair from one of them and confirm only
   that tab is controlled.
3. Click a configured link (a topic link by default) in A; B navigates, A stays.
4. Close B, then immediately click a topic link in A: A shows the no-response
   notice and does not navigate itself. Click the same link again and confirm
   the pair is cancelled.
5. Refresh B; A briefly shows the offline state, then the pair resumes and the
   trigger turns green.
6. With three visible tabs, start pairing in A and click **Cancel pairing
   request** in one of the others; A shows the "cancelled by" notice.
7. With three visible tabs, start pairing in A and hide one target before the
   overlay appears; no overlay while hidden. Bring it back; the overlay appears
   on the next broadcast.
8. Pair A–B, then start pairing in C and accept in B; B warns about the existing
   pair; after accepting, A–B is disconnected and C–B is paired.
9. Disconnect from either side; both clear.
10. Pair A (controller) with B (controlled). B's sidebar collapses and a green
    `rss` floating trigger appears at the bottom-left of its main outlet. A
    keeps its sidebar, so it has only the footer trigger (a green `tower-cell`)
    and no floating trigger.
11. Collapse A's sidebar manually: a green `tower-cell` floating trigger appears
    at the same spot. Expand the sidebar again and the floating trigger
    disappears.
12. Reload B: its sidebar collapses again automatically (the stored sidebar
    preference is untouched), the pair resumes, and the floating `rss` trigger
    is back.
13. Disconnect B; both floating triggers disappear. B's sidebar stays collapsed
    until it is reopened from the header, where the footer trigger is available.
14. Pair A–B, then close B: A's trigger turns red and its panel says the
    controlled pane is not responding; the icon returns to green after B is
    reopened and the pair resumes. Closing A instead turns B's floating trigger
    red. Leave B closed for 60 seconds and confirm A cancels the pairing
    automatically.
15. Add `^/c/` to `split_view_linker_forward_url_regexes`, reload both tabs and
    pair again; clicking a category link in A opens it in B. Remove `^/c/` and
    confirm category links stay in A again.
16. With the panel open on the paired controller, click the green linked status
    line; B flashes its `rss` icon for one second. Do the same from B's panel
    and confirm A flashes `tower-cell`.

## Files

```
about.json
settings.yml
locales/en.yml
locales/zh_CN.yml
common/common.scss
assets/split-view-linker.svg
javascripts/discourse/api-initializers/split-view-linker.js
javascripts/discourse/components/split-view-linker-button.gjs
javascripts/discourse/components/split-view-linker-floating.gjs
javascripts/discourse/components/split-view-linker-panel.gjs
javascripts/discourse/components/split-view-linker-overlay.gjs
javascripts/discourse/lib/split-view-linker.js
```

The button is registered into the `sidebar-footer-actions` plugin outlet, which
is the `.sidebar-footer-actions` element in Discourse's sidebar footer. The
panel and overlay are rendered from `above-site-header` (the application root)
so they are not clipped by the sidebar's scroll container and are available on
every client-side route, not only pages with a sidebar. The floating trigger is
rendered from `main-outlet-bottom` and positioned with CSS (`position: sticky`
plus a negative margin into the layout gutter), so no JavaScript measures the
layout; on routes that hide the bottom of the main outlet (for example the
full-page chat) it is not rendered.
