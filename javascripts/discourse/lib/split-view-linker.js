import { tracked } from "@glimmer/tracking";
import { i18n } from "discourse-i18n";
import DiscourseURL from "discourse/lib/url";
import { settings, themePrefix } from "virtual:theme";

const CHANNEL_NAME = "discourse-split-view-linker";
const STORAGE_KEY = "discourse-split-view-linker";
const PROTOCOL_VERSION = 1;

const ICON_MASTER = "split-view-linker-tower-cell";
const ICON_CONTROLLED = "split-view-linker-rss";

const OFFER_TTL = 1_200;
const OFFER_MAX_DURATION = 60_000;
const TICK_INTERVAL = 1000;
const EXPIRY_INTERVAL = 200;
const PEER_OFFLINE_AFTER = 3_000;
const IDENTIFY_FLASH_DURATION = 1_000;
const CLICK_SHIELD_DURATION = 500;
const TOUCH_CLICK_GUARD = 700;
const RESUME_RETRY_FOR = 5000;
const ACCEPT_TIMEOUT = 3_000;
const NAVIGATE_ACK_TIMEOUT = 300;
const DISCOVERY_TIMEOUT = 100;
const AUTO_PAIR_FALLBACK = 500;

function randomId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function t(key, params) {
  return i18n(themePrefix(`split_view_linker.${key}`), params);
}

class LocalStorageChannel {
  constructor(name, onMessage) {
    this.name = name;
    this.key = `${name}:message`;
    this.onMessage = onMessage;

    this.listener = (event) => {
      if (event.key !== this.key || !event.newValue) {
        return;
      }

      try {
        const data = JSON.parse(event.newValue);
        if (data?.__channel === this.name) {
          this.onMessage({ data });
        }
      } catch {
        // Ignore malformed messages written by other tabs.
      }
    };

    window.addEventListener("storage", this.listener);
  }

  postMessage(data) {
    try {
      localStorage.setItem(
        this.key,
        JSON.stringify({ ...data, __channel: this.name, __nonce: randomId() })
      );
    } catch {
      // Storage can be unavailable; pairing simply stops working.
    }
  }
}

class Channel {
  constructor(name, onMessage) {
    if (typeof BroadcastChannel !== "undefined") {
      this.broadcast = new BroadcastChannel(name);
      this.broadcast.onmessage = onMessage;
    } else {
      this.local = new LocalStorageChannel(name, onMessage);
    }
  }

  postMessage(data) {
    this.broadcast?.postMessage(data);
    this.local?.postMessage(data);
  }
}

class SplitViewLinker {
  @tracked started = false;
  @tracked panelOpen = false;
  @tracked panelAnchor = null;
  @tracked mode = "idle";
  @tracked role = null;
  @tracked pair = null;
  @tracked incomingOffer = null;
  @tracked peerOnline = false;
  @tracked peerVisible = false;
  @tracked peerTitle = "";
  @tracked peerUrl = "";
  @tracked notice = null;
  @tracked pendingAccept = false;
  @tracked offer = null;
  @tracked identityFlash = false;
  @tracked clickShield = false;
  @tracked isVisible =
    typeof document !== "undefined" && document.visibilityState === "visible";

  tabId = "";

  #instanceId = "";
  #startedAt = 0;
  #channel = null;
  #tickTimer = null;
  #expiryTimer = null;
  #noticeTimer = null;
  #identityFlashTimer = null;
  #clickShieldTimer = null;
  #lastInsideTouchAt = 0;
  #pendingAcceptTimer = null;
  #pendingNavigate = null;
  #pendingNavigateTimer = null;
  #lastPeerSeenAt = 0;
  #resumeUntil = 0;
  #regeneratedTabId = false;
  #container = null;
  #sidebarAnimateTimer = null;
  #forwardRegexCache = null;
  #offlineClickUrl = null;
  #discovery = null;

  get paired() {
    return this.mode === "paired" && Boolean(this.pair);
  }

  // Real-time link state, used by the trigger appearance and the panel.
  get linkState() {
    if (this.mode === "offering") {
      return "offering";
    }

    if (!this.paired) {
      return "idle";
    }

    return this.peerOnline ? "linked" : "offline";
  }

  get iconName() {
    return this.paired && this.role === "controlled"
      ? ICON_CONTROLLED
      : ICON_MASTER;
  }

  get showFloatingTrigger() {
    // Do not show a floating trigger while an initial pairing request is
    // pending; it looks like a successful pairing. Re-pairing keeps it because
    // the old pair still exists and the panel may be anchored to it.
    return (
      this.mode === "paired" ||
      (this.mode === "offering" && Boolean(this.pair))
    );
  }

  get triggerTitle() {
    if (this.paired) {
      const role = this.role === "master" ? "controlling" : "controlled";
      const key = this.peerOnline ? role : `${role}_offline`;

      return t(key, { title: this.peerTitle || "…" });
    }

    if (this.mode === "offering") {
      return t("waiting");
    }

    return t("title");
  }

  get forwardRegexes() {
    if (!this.#forwardRegexCache) {
      const raw = settings.split_view_linker_forward_url_regexes ?? "^/t/";
      const items = Array.isArray(raw) ? raw : String(raw).split("|");

      this.#forwardRegexCache = items
        .map((item) => String(item).trim())
        .filter(Boolean)
        .map((pattern) => {
          try {
            return new RegExp(pattern);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    }

    return this.#forwardRegexCache;
  }

  attachContainer(container) {
    this.#container = container;
  }

  start() {
    if (this.started) {
      return;
    }

    try {
      if (window.top !== window.self) {
        return;
      }
    } catch {
      return;
    }

    this.started = true;
    this.#startedAt = Date.now();
    this.#instanceId = randomId();

    const stored = this.#readStorage();
    this.tabId = stored.tabId || randomId();

    if (stored.role && stored.pairId && stored.peerTabId) {
      this.mode = "paired";
      this.role = stored.role;
      this.pair = {
        pairId: stored.pairId,
        peerTabId: stored.peerTabId,
        peerTitle: stored.peerTitle || "",
        peerUrl: stored.peerUrl || "",
      };
      this.peerTitle = this.pair.peerTitle;
      this.peerUrl = this.pair.peerUrl;
      this.#lastPeerSeenAt = Date.now();
      this.#resumeUntil = Date.now() + RESUME_RETRY_FOR;
    }

    this.#saveStorage();

    try {
      this.#channel = new Channel(CHANNEL_NAME, (event) =>
        this.#onMessage(event)
      );
    } catch {
      this.started = false;
      return;
    }

    window.addEventListener("pagehide", () => this.#onPageHide());
    document.addEventListener("visibilitychange", () =>
      this.#onVisibilityChange()
    );
    document.addEventListener("click", this.#onDocumentClick, true);
    document.body.addEventListener("click", this.#onBodyPropagation, false);
    document.body.addEventListener("pointerdown", this.#onBodyPropagation, false);
    document.body.addEventListener("touchstart", this.#onBodyPropagation, {
      passive: true,
    });
    document.addEventListener("pointerdown", this.#onDocumentPointerDown, true);
    document.addEventListener("touchstart", this.#onDocumentTouchStart, {
      capture: true,
      passive: true,
    });
    document.addEventListener("touchend", this.#onDocumentTouchEnd, {
      capture: true,
      passive: false,
    });

    this.#tickTimer = setInterval(() => this.#tick(), TICK_INTERVAL);
    this.#expiryTimer = setInterval(() => this.#checkExpiry(), EXPIRY_INTERVAL);

    this.#postStartupDiscovery();

    if (this.mode === "paired") {
      this.#postResume();

      // A controlled pane always comes back with its sidebar collapsed, even
      // when the user had expanded it before reloading. This is still
      // tab-local state and never touches the persisted preference. Only the
      // tracked field is written here, so no viewport-dependent getter is read
      // during the site initialization phase.
      if (this.role === "controlled") {
        this.#hideSidebarState();
      }
    }
  }

  // Called by the api initializer after each client-side route change.
  onPageChange() {
    this.panelOpen = false;

    if (this.mode !== "paired") {
      return;
    }

    this.#postPresence();

    if (this.role === "controlled") {
      this.#post("location", {
        targetTabId: this.pair.peerTabId,
        pairId: this.pair.pairId,
      });
    }
  }

  closePanel = () => {
    this.panelOpen = false;
    this.#raiseClickShield();
  };

  #raiseClickShield() {
    this.clickShield = true;
    clearTimeout(this.#clickShieldTimer);
    this.#clickShieldTimer = setTimeout(() => {
      this.clickShield = false;
      this.#clickShieldTimer = null;
    }, CLICK_SHIELD_DURATION);
  }

  // Capture clicks on any same-origin link whose URL matches the configured
  // patterns, so forwarding is not limited to topic-list links.
  #onDocumentPointerDown = (event) => {
    if (event.pointerType && event.pointerType !== "mouse") {
      this.#recordInsideTouch(event);
    }
  };

  #onDocumentTouchStart = (event) => {
    this.#recordInsideTouch(event);
  };

  #onDocumentTouchEnd = (event) => {
    if (!this.#lastInsideTouchAt) {
      return;
    }

    if (Date.now() - this.#lastInsideTouchAt > TOUCH_CLICK_GUARD) {
      this.#lastInsideTouchAt = 0;
      return;
    }

    // If the overlay closed between touchstart and touchend, suppress the
    // synthetic click before it reaches the content underneath.
    if (!this.incomingOffer && !this.panelOpen) {
      event.preventDefault();
      this.#lastInsideTouchAt = 0;
    }
  };

  #isInsideOurUi(element) {
    return Boolean(element.closest('[class*="split-view-linker"]'));
  }

  // Runs on body, after Ember's #main dispatcher has delivered target actions
  // but before document-level click-away handlers such as the mobile
  // sidebar's collapseSidebar.
  #onBodyPropagation = (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    if (this.#isInsideOurUi(event.target)) {
      event.stopPropagation();
    }
  };

  #recordInsideTouch(event) {
    if (!(event.target instanceof Element)) {
      return;
    }

    if (!event.target.closest(".split-view-linker__card")) {
      return;
    }

    this.#lastInsideTouchAt = Date.now();
  }

  #shouldBlockTouchClick(event) {
    if (!this.#lastInsideTouchAt) {
      return false;
    }

    if (Date.now() - this.#lastInsideTouchAt > TOUCH_CLICK_GUARD) {
      this.#lastInsideTouchAt = 0;
      return false;
    }

    if (!(event.target instanceof Element)) {
      return false;
    }

    // A click that still lands inside the component is legitimate; a click
    // that lands on page content right after a touch inside the overlay is
    // the browser replaying the tap after the overlay disappeared.
    if (this.#isInsideOurUi(event.target)) {
      return false;
    }

    this.#lastInsideTouchAt = 0;
    return true;
  }

  // Capture clicks on any same-origin link whose URL matches the configured
  // patterns, so forwarding is not limited to topic-list clicks.
  #onDocumentClick = (event) => {
    if (!event || event.defaultPrevented) {
      return;
    }

    if (this.#shouldBlockTouchClick(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (this.mode !== "paired" || this.role !== "master") {
      return;
    }

    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (event.button !== undefined && event.button !== 0)
    ) {
      return;
    }

    if (!(event.target instanceof Element)) {
      return;
    }

    let link = event.target.closest("a[href]");
    if (!link || link.closest(".split-view-linker")) {
      return;
    }

    // Horizon's high-context cards redirect excerpt clicks to the topic title
    // link (last unread), except for the explicit "read more" affordance.
    // Our capture handler runs before that theme transformer, so mirror it
    // here instead of treating an excerpt href as an ordinary topic link.
    link = this.#resolveHorizonExcerptLink(link, event.target);

    if (link.target && link.target !== "_self") {
      return;
    }

    if (
      link.hasAttribute("download") ||
      link.dataset.method ||
      link.dataset.remote
    ) {
      return;
    }

    let url;
    try {
      url = new URL(link.href, window.location.href);
    } catch {
      return;
    }

    if (url.origin !== window.location.origin) {
      return;
    }

    // In-page anchors and same-route links keep their normal behaviour.
    if (
      url.pathname === window.location.pathname &&
      url.search === window.location.search
    ) {
      return;
    }

    if (!this.#isForwardableUrl(url.href)) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (!this.peerOnline) {
      if (this.#offlineClickUrl === url.href) {
        this.#offlineClickUrl = null;
        this.disconnect();
        // The user asked to open the link by clicking it a second time; the
        // controlled pane is unreachable, so continue in this tab.
        DiscourseURL.routeTo(url.href);
        return;
      }

      this.#offlineClickUrl = url.href;
      this.#setNotice(t("notice_peer_unavailable"));
      return;
    }

    this.#offlineClickUrl = null;
    this.#navigatePeer(url.href);
  };

  startOffer = () => this.#beginOffer(false);

  rePair = () => this.#beginOffer(true);

  #beginOffer(allowExistingPair) {
    if (allowExistingPair) {
      if (this.mode !== "paired" || this.role !== "master" || !this.pair) {
        return;
      }
    } else if (this.mode !== "idle") {
      return;
    }

    if (!this.isVisible) {
      this.#setNotice(t("notice_not_visible"));
      return;
    }

    // For a re-pair the old pair is kept until a new peer accepts; cancelling
    // or timing out restores it.
    this.mode = "offering";
    this.offer = {
      requestId: randomId(),
      startedAt: Date.now(),
      autoTabId: null,
    };
    this.incomingOffer = null;
    this.pendingAccept = false;
    this.#setNotice(null);
    this.#startDiscovery();
  }

  cancelOffer = () => {
    if (this.mode === "offering") {
      this.#raiseClickShield();
      this.#stopOffer("cancelled", true);
    }
  };

  acceptOffer = () => {
    const offer = this.incomingOffer;

    if (
      !offer ||
      this.pendingAccept ||
      !this.isVisible ||
      Date.now() > offer.expiresAt
    ) {
      return;
    }

    this.#raiseClickShield();
    this.#sendAccept(offer);
  };

  #sendAccept(offer) {
    this.pendingAccept = true;
    this.#setNotice(null);

    const existing = this.pair;
    if (this.mode === "offering") {
      this.#stopOffer("superseded", false);
    }

    this.#post("accept", {
      targetTabId: offer.masterTabId,
      requestId: offer.requestId,
      hasExistingPair: !!existing,
      existingPairId: existing?.pairId,
      existingPeerTabId: existing?.peerTabId,
      visible: true,
    });

    this.#pendingAcceptTimer = setTimeout(() => {
      if (!this.pendingAccept) {
        return;
      }

      this.pendingAccept = false;
      this.incomingOffer = null;
      this.#setNotice(t("timeout"));
    }, ACCEPT_TIMEOUT);
  }

  cancelIncomingOffer = () => {
    const offer = this.incomingOffer;

    if (!offer || this.pendingAccept) {
      return;
    }

    this.#post("offer-cancel", {
      targetTabId: offer.masterTabId,
      requestId: offer.requestId,
    });

    this.#raiseClickShield();
    this.incomingOffer = null;
    this.#setNotice(t("request_cancelled"));
  };

  disconnect = () => {
    if (this.mode !== "paired" || !this.pair) {
      return;
    }

    this.#post("unpair", {
      pairId: this.pair.pairId,
      reason: "manual",
    });

    this.#raiseClickShield();
    this.#clearPairLocal("disconnected", true);
  };

  // Asked from the panel's status line: make the peer flash its own role icon.
  flashPeerIdentity = () => {
    if (this.mode !== "paired" || !this.pair || !this.peerOnline) {
      return;
    }

    this.#post("identify", {
      targetTabId: this.pair.peerTabId,
      pairId: this.pair.pairId,
    });
  };

  #onMessage(event) {
    const data = event?.data;

    if (!data || data.v !== PROTOCOL_VERSION) {
      return;
    }

    if (data.type === "discover") {
      this.#handleDiscover(data);
      return;
    }

    if (data.type === "discover-ack") {
      this.#handleDiscoverAck(data);
      return;
    }

    if (data.type === "tab-conflict" && data.targetTabId === this.tabId) {
      this.#handleTabConflict();
      return;
    }

    if (data.fromTabId === this.tabId) {
      return;
    }

    switch (data.type) {
      case "offer":
        this.#handleOffer(data);
        break;
      case "offer-cancel":
        this.#handleOfferCancel(data);
        break;
      case "offer-end":
        this.#handleOfferEnd(data);
        break;
      case "accept":
        this.#handleAccept(data);
        break;
      case "paired":
        this.#handlePaired(data);
        break;
      case "paired-ack":
        this.#handlePairedAck(data);
        break;
      case "unpair":
        this.#handleUnpair(data);
        break;
      case "presence":
        this.#handlePresence(data);
        break;
      case "resume":
        this.#handleResume(data);
        break;
      case "resume-ack":
        this.#handleResumeAck(data);
        break;
      case "resume-miss":
        this.#handleResumeMiss(data);
        break;
      case "navigate":
        this.#handleNavigate(data);
        break;
      case "navigate-ack":
        this.#handleNavigateAck(data);
        break;
      case "location":
        this.#handleLocation(data);
        break;
      case "suspend":
        this.#handleSuspend(data);
        break;
      case "identify":
        this.#handleIdentify(data);
        break;
    }
  }

  #postStartupDiscovery() {
    this.#post("discover", {
      discoveryId: randomId(),
      startup: true,
      instanceId: this.#instanceId,
      startedAt: this.#startedAt,
    });
  }

  #handleDiscover(data) {
    if (
      data.fromTabId === this.tabId &&
      data.instanceId &&
      data.instanceId !== this.#instanceId
    ) {
      this.#handleTabIdCollision(data);
    }

    this.#post("discover-ack", {
      targetTabId: data.fromTabId,
      discoveryId: data.discoveryId,
      available: this.isVisible && this.mode === "idle" && !this.pair,
      instanceId: this.#instanceId,
      startedAt: this.#startedAt,
    });
  }

  #startDiscovery() {
    const discovery = {
      id: randomId(),
      replies: new Set(),
      timer: null,
    };
    this.#discovery = discovery;
    this.#post("discover", {
      discoveryId: discovery.id,
      instanceId: this.#instanceId,
      startedAt: this.#startedAt,
    });
    discovery.timer = setTimeout(
      () => this.#finishDiscovery(),
      DISCOVERY_TIMEOUT
    );
  }

  #handleDiscoverAck(data) {
    if (
      data.fromTabId === this.tabId &&
      data.instanceId &&
      data.instanceId !== this.#instanceId
    ) {
      this.#handleTabIdCollision(data);
      return;
    }

    const discovery = this.#discovery;

    if (
      !discovery ||
      data.targetTabId !== this.tabId ||
      data.discoveryId !== discovery.id ||
      data.available !== true
    ) {
      return;
    }

    discovery.replies.add(data.fromTabId);

    if (discovery.replies.size > 1) {
      this.#finishDiscovery();
    }
  }

  #finishDiscovery() {
    const discovery = this.#discovery;
    if (!discovery) {
      return;
    }

    this.#discovery = null;
    clearTimeout(discovery.timer);

    if (this.mode !== "offering" || !this.offer) {
      return;
    }

    const replies = [...discovery.replies];

    if (replies.length === 1) {
      const requestId = this.offer.requestId;
      this.offer.autoTabId = replies[0];
      this.#sendOffer();

      setTimeout(() => {
        if (
          this.mode !== "offering" ||
          !this.offer ||
          this.offer.requestId !== requestId ||
          !this.offer.autoTabId
        ) {
          return;
        }

        this.offer.autoTabId = null;
        this.#sendOffer();
      }, AUTO_PAIR_FALLBACK);
      return;
    }

    this.#sendOffer();
  }

  #handleOffer(data) {
    if (data.targetTabId && data.targetTabId !== this.tabId) {
      return;
    }

    if (this.pendingAccept) {
      return;
    }

    if (this.mode === "paired" && this.pair?.peerTabId === data.fromTabId) {
      return;
    }

    const now = Date.now();
    const offer = {
      requestId: data.requestId,
      masterTabId: data.fromTabId,
      masterTitle: data.fromTitle,
      masterUrl: data.fromUrl,
      expiresAt: now + OFFER_TTL,
    };

    if (this.#canAutoAccept(data)) {
      this.#autoAcceptOffer(offer);
      return;
    }

    if (this.incomingOffer?.requestId === data.requestId) {
      this.incomingOffer = {
        ...this.incomingOffer,
        masterTitle: data.fromTitle,
        masterUrl: data.fromUrl,
        expiresAt: now + OFFER_TTL,
      };
      return;
    }

    this.incomingOffer = offer;
  }

  #canAutoAccept(data) {
    return (
      data.auto === true &&
      data.targetTabId === this.tabId &&
      this.mode === "idle" &&
      !this.pair &&
      this.isVisible
    );
  }

  #autoAcceptOffer(offer) {
    this.#sendAccept(offer);
    // No incoming offer means no overlay is rendered for the automatic path.
    this.incomingOffer = null;
  }

  #handleOfferCancel(data) {
    if (this.mode === "offering" && this.offer?.requestId === data.requestId) {
      this.#stopOffer("cancelled", false);
      this.#setNotice(
        t("notice_request_cancelled", { title: data.fromTitle || "…" })
      );
      return;
    }

    if (this.incomingOffer?.requestId === data.requestId) {
      this.incomingOffer = null;
      this.pendingAccept = false;
      this.#clearPendingAcceptTimer();
    }
  }

  #handleOfferEnd(data) {
    if (this.mode === "offering" && this.offer?.requestId === data.requestId) {
      this.offer = null;
      this.#clearDiscovery();
      this.mode = this.pair ? "paired" : "idle";
    }

    if (this.incomingOffer?.requestId === data.requestId) {
      this.incomingOffer = null;
      this.pendingAccept = false;
      this.#clearPendingAcceptTimer();
    }
  }

  #handleAccept(data) {
    if (
      data.targetTabId !== this.tabId ||
      this.mode !== "offering" ||
      !this.offer ||
      data.requestId !== this.offer.requestId
    ) {
      return;
    }

    const pairId = randomId();
    const oldPair = this.pair;

    if (oldPair && oldPair.peerTabId !== data.fromTabId) {
      this.#post("unpair", {
        targetTabId: oldPair.peerTabId,
        pairId: oldPair.pairId,
        reason: "replaced",
      });
    }

    this.offer = null;
    this.#clearDiscovery();
    this.mode = "paired";
    this.role = "master";
    this.pair = {
      pairId,
      peerTabId: data.fromTabId,
      peerTitle: data.fromTitle,
      peerUrl: data.fromUrl,
    };
    this.peerTitle = data.fromTitle || "";
    this.peerUrl = data.fromUrl || "";
    this.peerOnline = true;
    this.peerVisible = data.visible !== false;
    this.incomingOffer = null;
    this.pendingAccept = false;
    this.#lastPeerSeenAt = Date.now();
    this.#saveStorage();

    this.#post("paired", {
      targetTabId: data.fromTabId,
      pairId,
      masterTabId: this.tabId,
      masterTitle: document.title,
      masterUrl: window.location.href,
      controlledTabId: data.fromTabId,
    });
    this.#post("offer-end", { requestId: data.requestId, reason: "paired" });
    this.panelOpen = false;
    this.#setNotice(null);
  }

  #handlePaired(data) {
    if (
      !data.pairId ||
      data.targetTabId !== this.tabId ||
      this.pair?.pairId === data.pairId
    ) {
      return;
    }

    const oldPair = this.pair;
    if (oldPair) {
      this.#post("unpair", { pairId: oldPair.pairId, reason: "replaced" });
    }

    this.#clearDiscovery();
    this.mode = "paired";
    this.role = "controlled";
    this.pair = {
      pairId: data.pairId,
      peerTabId: data.masterTabId,
      peerTitle: data.masterTitle,
      peerUrl: data.masterUrl,
    };
    this.peerTitle = data.masterTitle || "";
    this.peerUrl = data.masterUrl || "";
    this.peerOnline = true;
    this.peerVisible = true;
    this.incomingOffer = null;
    this.pendingAccept = false;
    this.#clearPendingAcceptTimer();
    this.#lastPeerSeenAt = Date.now();
    this.#saveStorage();

    this.#post("paired-ack", {
      targetTabId: data.masterTabId,
      pairId: data.pairId,
    });
    this.#postPresence();
    this.panelOpen = false;
    this.#setNotice(null);
    this.#collapseApplicationSidebar();
  }

  // Boot-safe variant: only writes the tab-local tracked field, never reads
  // the viewport-dependent `sidebarEnabled` / `showSidebar` getters (reading
  // those during the site initialization phase triggers
  // `discourse.static-viewport-initialization`).
  #hideSidebarState() {
    try {
      const controller = this.#container?.lookup?.("controller:application");

      if (!controller) {
        return;
      }

      // `showSidebar` is per-tab UI state; the user's persisted preference is
      // only written by `toggleSidebar()` (as `sidebar-hidden` in the
      // key-value store). Never call that here, and write the tracked field
      // directly so a theme override of the public setter cannot persist the
      // auto-collapse either. A reload or a new tab therefore keeps the
      // sidebar exactly as the user left it.
      if ("_showSidebar" in controller) {
        controller._showSidebar = false;
      } else {
        controller.set("showSidebar", false);
      }
    } catch {
      // Collapsing the sidebar is a convenience; pairing works without it.
    }
  }

  #collapseApplicationSidebar() {
    try {
      const controller = this.#container?.lookup?.("controller:application");

      if (!controller?.sidebarEnabled || !controller.showSidebar) {
        return;
      }

      document.body.classList.add("sidebar-animate");
      clearTimeout(this.#sidebarAnimateTimer);
      this.#sidebarAnimateTimer = setTimeout(() => {
        document.body.classList.remove("sidebar-animate");
        this.#sidebarAnimateTimer = null;
      }, 250);

      this.#hideSidebarState();
    } catch {
      // Collapsing the sidebar is a convenience; pairing works without it.
    }
  }

  #handlePairedAck(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (!this.pair || data.pairId !== this.pair.pairId) {
      return;
    }

    if (data.fromTabId !== this.pair.peerTabId) {
      return;
    }

    this.peerOnline = true;
    this.#lastPeerSeenAt = Date.now();
  }

  #handleUnpair(data) {
    if (
      !this.pair ||
      data.pairId !== this.pair.pairId ||
      (data.targetTabId && data.targetTabId !== this.tabId)
    ) {
      return;
    }

    this.#clearPairLocal(
      data.reason === "replaced" ? "replaced" : "disconnected",
      true
    );
  }

  #handlePresence(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (!this.pair || data.pairId !== this.pair.pairId) {
      return;
    }

    if (data.fromTabId !== this.pair.peerTabId) {
      return;
    }

    this.peerOnline = true;
    this.peerVisible = data.visible !== false;
    this.#lastPeerSeenAt = Date.now();

    if (data.fromTitle && data.fromTitle !== this.peerTitle) {
      this.peerTitle = data.fromTitle;
      this.pair = { ...this.pair, peerTitle: data.fromTitle };
    }

    if (data.fromUrl) {
      this.peerUrl = data.fromUrl;
    }
  }

  #handleResume(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (!this.pair || data.pairId !== this.pair.pairId) {
      this.#post("resume-miss", {
        targetTabId: data.fromTabId,
        pairId: data.pairId,
      });
      return;
    }

    if (data.fromTabId !== this.pair.peerTabId) {
      return;
    }

    this.peerOnline = true;
    this.#lastPeerSeenAt = Date.now();

    if (data.fromTitle) {
      this.peerTitle = data.fromTitle;
    }

    if (data.fromUrl) {
      this.peerUrl = data.fromUrl;
    }

    this.#post("resume-ack", {
      targetTabId: data.fromTabId,
      pairId: data.pairId,
      role: this.role,
      visible: this.isVisible,
    });
  }

  #handleResumeAck(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (!this.pair || data.pairId !== this.pair.pairId) {
      return;
    }

    if (data.fromTabId !== this.pair.peerTabId) {
      return;
    }

    this.peerOnline = true;
    this.peerVisible = data.visible !== false;
    this.#lastPeerSeenAt = Date.now();

    if (data.fromTitle) {
      this.peerTitle = data.fromTitle;
    }

    if (data.fromUrl) {
      this.peerUrl = data.fromUrl;
    }
  }

  #handleResumeMiss(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (!this.pair || data.pairId !== this.pair.pairId) {
      return;
    }

    this.#clearPairLocal("expired", true);
  }

  #handleNavigate(data) {
    if (
      this.mode !== "paired" ||
      this.role !== "controlled" ||
      !this.pair ||
      data.pairId !== this.pair.pairId ||
      data.fromTabId !== this.pair.peerTabId ||
      !this.#isForwardableUrl(data.url)
    ) {
      return;
    }

    this.#post("navigate-ack", {
      targetTabId: data.fromTabId,
      requestId: data.requestId,
    });

    DiscourseURL.routeTo(data.url);
  }

  #handleNavigateAck(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (this.#pendingNavigate?.requestId !== data.requestId) {
      return;
    }

    clearTimeout(this.#pendingNavigateTimer);
    this.#pendingNavigate = null;
    this.#pendingNavigateTimer = null;
  }

  #handleLocation(data) {
    if (data.targetTabId !== this.tabId) {
      return;
    }

    if (!this.pair || data.pairId !== this.pair.pairId) {
      return;
    }

    if (data.fromTabId !== this.pair.peerTabId) {
      return;
    }

    if (data.fromTitle) {
      this.peerTitle = data.fromTitle;
    }

    if (data.fromUrl) {
      this.peerUrl = data.fromUrl;
    }
  }

  #handleSuspend(data) {
    if (!this.pair || data.pairId !== this.pair.pairId) {
      return;
    }

    if (data.fromTabId === this.pair.peerTabId) {
      this.peerOnline = false;

      if (this.#pendingNavigate) {
        this.#offlineClickUrl = this.#pendingNavigate.url;
        clearTimeout(this.#pendingNavigateTimer);
        this.#pendingNavigate = null;
        this.#pendingNavigateTimer = null;
        this.#setNotice(t("notice_peer_unavailable"));
      }
    }
  }

  #handleIdentify(data) {
    if (
      data.targetTabId !== this.tabId ||
      !this.pair ||
      data.pairId !== this.pair.pairId ||
      data.fromTabId !== this.pair.peerTabId
    ) {
      return;
    }

    this.identityFlash = true;
    clearTimeout(this.#identityFlashTimer);
    this.#identityFlashTimer = setTimeout(() => {
      this.identityFlash = false;
      this.#identityFlashTimer = null;
    }, IDENTIFY_FLASH_DURATION);
  }

  #handleTabIdCollision(data) {
    const theirStartedAt = data.startedAt || 0;
    const newer =
      this.#startedAt > theirStartedAt ||
      (this.#startedAt === theirStartedAt &&
        this.#instanceId > (data.instanceId || ""));

    if (newer) {
      this.#regenerateTabId();
    } else {
      this.#post("tab-conflict", {
        targetTabId: data.fromTabId,
        startedAt: this.#startedAt,
      });
    }
  }

  #handleTabConflict() {
    if (this.#regeneratedTabId) {
      return;
    }

    this.#regenerateTabId();
  }

  #regenerateTabId() {
    this.#regeneratedTabId = true;
    this.tabId = randomId();
    this.#postStartupDiscovery();

    if (this.pair || this.mode !== "idle") {
      this.#clearPairLocal("duplicate", true);
    } else {
      this.#saveStorage();
    }
  }

  #tick() {
    const now = Date.now();

    if (this.peerOnline) {
      this.#offlineClickUrl = null;
    }

    if (this.mode === "offering" && this.offer) {
      if (now - this.offer.startedAt >= OFFER_MAX_DURATION) {
        this.#stopOffer("timeout", true);
      } else {
        this.#sendOffer();
      }
    }

    if (this.mode === "paired" && this.pair) {
      if (
        this.#lastPeerSeenAt &&
        now - this.#lastPeerSeenAt > PEER_OFFLINE_AFTER
      ) {
        this.peerOnline = false;
      }

      this.#postPresence();

      if (!this.peerOnline && this.#resumeUntil > now) {
        this.#postResume();
      }
    }
  }

  #checkExpiry() {
    if (
      this.incomingOffer &&
      !this.pendingAccept &&
      Date.now() > this.incomingOffer.expiresAt
    ) {
      this.incomingOffer = null;
    }
  }

  #sendOffer() {
    if (this.mode !== "offering" || !this.offer || this.#discovery) {
      return;
    }

    const payload = {
      requestId: this.offer.requestId,
      startedAt: this.offer.startedAt,
    };

    if (this.offer.autoTabId) {
      payload.targetTabId = this.offer.autoTabId;
      payload.auto = true;
    }

    this.#post("offer", payload);
  }

  #stopOffer(reason, notify) {
    const requestId = this.offer?.requestId;

    if (this.mode === "offering") {
      this.mode = this.pair ? "paired" : "idle";
    }

    this.offer = null;
    this.#clearDiscovery();

    if (requestId) {
      this.#post("offer-end", { requestId, reason });
    }

    if (notify) {
      this.#setNotice(
        t(
          reason === "timeout"
            ? "timeout"
            : "request_cancelled"
        )
      );
    }
  }

  #postResume() {
    if (!this.pair) {
      return;
    }

    this.#post("resume", {
      targetTabId: this.pair.peerTabId,
      pairId: this.pair.pairId,
      role: this.role,
    });
  }

  #postPresence() {
    if (!this.pair) {
      return;
    }

    this.#post("presence", {
      targetTabId: this.pair.peerTabId,
      pairId: this.pair.pairId,
      role: this.role,
      visible: this.isVisible,
    });
  }

  #navigatePeer(url) {
    if (!this.pair) {
      return;
    }

    const requestId = randomId();
    this.#pendingNavigate = { requestId, url };
    clearTimeout(this.#pendingNavigateTimer);

    this.#pendingNavigateTimer = setTimeout(() => {
      const pending = this.#pendingNavigate;
      this.#pendingNavigate = null;
      this.#pendingNavigateTimer = null;

      if (pending?.requestId === requestId) {
        // Never navigate the controller itself: treat a missing ack as the
        // controlled pane being unreachable.
        this.peerOnline = false;
        this.#offlineClickUrl = pending.url;
        this.#setNotice(t("notice_peer_unavailable"));
      }
    }, NAVIGATE_ACK_TIMEOUT);

    this.#post("navigate", {
      targetTabId: this.pair.peerTabId,
      pairId: this.pair.pairId,
      url,
      requestId,
    });
  }

  #onVisibilityChange() {
    this.isVisible = document.visibilityState === "visible";

    if (this.mode === "paired") {
      this.#postPresence();
    }
  }

  #onPageHide() {
    if (!this.pair) {
      return;
    }

    this.#post("suspend", {
      targetTabId: this.pair.peerTabId,
      pairId: this.pair.pairId,
    });
  }

  #clearDiscovery() {
    if (this.#discovery) {
      clearTimeout(this.#discovery.timer);
      this.#discovery = null;
    }
  }

  #clearPairLocal(reason, notify) {
    this.mode = "idle";
    this.role = null;
    this.pair = null;
    this.offer = null;
    this.incomingOffer = null;
    this.pendingAccept = false;
    this.peerOnline = false;
    this.peerVisible = false;
    this.peerTitle = "";
    this.peerUrl = "";
    this.#lastPeerSeenAt = 0;
    this.#resumeUntil = 0;
    this.#clearPendingAcceptTimer();
    clearTimeout(this.#pendingNavigateTimer);
    this.#pendingNavigate = null;
    this.#pendingNavigateTimer = null;
    this.#offlineClickUrl = null;
    this.identityFlash = false;
    clearTimeout(this.#identityFlashTimer);
    this.#identityFlashTimer = null;
    this.#clearDiscovery();
    this.#saveStorage();

    if (!notify) {
      return;
    }

    const key =
      reason === "replaced"
        ? "notice_replaced"
        : reason === "expired"
          ? "notice_pair_expired"
          : reason === "duplicate"
            ? "notice_duplicate"
            : "notice_disconnected";

    this.#setNotice(t(key));
  }

  #setNotice(text) {
    if (!text) {
      this.notice = null;
      return;
    }

    this.notice = { text };
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => {
      this.notice = null;
    }, 6000);
  }

  #clearPendingAcceptTimer() {
    clearTimeout(this.#pendingAcceptTimer);
    this.#pendingAcceptTimer = null;
  }

  #resolveHorizonExcerptLink(link, target) {
    if (
      !link.classList.contains("topic-excerpt") ||
      !link.closest(".hc-topic-card") ||
      target.closest(".topic-excerpt-more")
    ) {
      return link;
    }

    return link.closest("tr")?.querySelector("a.raw-topic-link") || link;
  }

  #isForwardableUrl(url) {
    try {
      const parsed = new URL(url, window.location.href);

      if (parsed.origin !== window.location.origin) {
        return false;
      }

      // Query and hash are still forwarded; only the pathname is matched.
      return this.forwardRegexes.some((pattern) =>
        pattern.test(parsed.pathname)
      );
    } catch {
      return false;
    }
  }

  #post(type, payload = {}) {
    this.#channel?.postMessage({
      v: PROTOCOL_VERSION,
      type,
      fromTabId: this.tabId,
      fromTitle: document.title,
      fromUrl: window.location.href,
      visible: this.isVisible,
      ...payload,
    });
  }

  #readStorage() {
    try {
      return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "{}");
    } catch {
      return {};
    }
  }

  #saveStorage() {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          tabId: this.tabId,
          role: this.role,
          pairId: this.pair?.pairId ?? null,
          peerTabId: this.pair?.peerTabId ?? null,
          peerTitle: this.pair?.peerTitle ?? "",
          peerUrl: this.pair?.peerUrl ?? "",
        })
      );
    } catch {
      // Persistence is best-effort; pairing still works for this page load.
    }
  }
}

export default new SplitViewLinker();
