import Component from "@glimmer/component";
import { on } from "@ember/modifier";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import willDestroy from "@ember/render-modifiers/modifiers/will-destroy";
import { i18n } from "discourse-i18n";
import DButton from "discourse/ui-kit/d-button";
import dIcon from "discourse/ui-kit/helpers/d-icon";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";

export default class SplitViewLinkerPanel extends Component {
  get state() {
    return splitViewLinker;
  }

  get description() {
    return i18n(themePrefix("split_view_linker.description"));
  }

  get notice() {
    return this.state.notice;
  }

  get canStart() {
    return this.state.mode === "idle";
  }

  get canCancel() {
    return this.state.mode === "offering";
  }

  get canDisconnect() {
    return this.state.mode === "paired";
  }

  get canRePair() {
    return this.state.mode === "paired" && this.state.role === "master";
  }

  get showHidden() {
    return (
      this.state.mode === "paired" &&
      this.state.peerOnline &&
      !this.state.peerVisible
    );
  }

  get hiddenText() {
    const key =
      this.state.role === "master"
        ? "controlling_peer_hidden"
        : "controlled_peer_hidden";

    return i18n(themePrefix(`split_view_linker.${key}`));
  }

  get showStatus() {
    return this.state.mode !== "idle";
  }

  get statusTone() {
    if (this.state.mode === "paired") {
      return this.state.peerOnline ? "linked" : "offline";
    }

    return this.state.mode === "offering" ? "waiting" : "idle";
  }

  get statusText() {
    if (this.state.mode === "offering") {
      return i18n(themePrefix("split_view_linker.waiting"));
    }

    if (this.state.mode === "paired") {
      const role = this.state.role === "master" ? "controlling" : "controlled";
      const key = this.state.peerOnline ? role : `${role}_offline`;

      return i18n(themePrefix(`split_view_linker.${key}`), {
        title: this.state.peerTitle || "…",
      });
    }

    return "";
  }

  @action
  position(element) {
    this.panelElement = element;
    this.place();

    this.resizeHandler = () => this.place();
    window.addEventListener("resize", this.resizeHandler);

    (element.querySelector("[data-autofocus]") || element).focus();
  }

  @action
  place() {
    const anchor = this.args.anchor;
    const panel = this.panelElement;

    if (!anchor || !panel) {
      return;
    }

    const rect = anchor.getBoundingClientRect();
    const margin = 8;
    const width = panel.offsetWidth || 340;

    let left = rect.left;
    if (left + width > window.innerWidth - margin) {
      left = window.innerWidth - width - margin;
    }
    left = Math.max(margin, left);

    panel.style.left = `${left}px`;
    panel.style.top = "auto";
    panel.style.bottom = `${Math.max(
      margin,
      window.innerHeight - rect.top + margin
    )}px`;
  }

  @action
  cleanup() {
    window.removeEventListener("resize", this.resizeHandler);
  }

  @action
  flashPeerIdentity() {
    if (this.statusTone !== "linked") {
      return;
    }

    this.state.flashPeerIdentity();
  }

  @action
  stopClickPropagation(event) {
    event.stopPropagation();
  }

  @action
  close(event) {
    event?.stopPropagation();
    const anchor = this.args.anchor;
    const focusTarget = anchor?.matches?.("button")
      ? anchor
      : anchor?.querySelector("button");

    focusTarget?.focus();
    this.args.onClose();
  }

  @action
  onKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
      return;
    }

    if (event.key !== "Tab") {
      return;
    }

    const focusables = [
      ...event.currentTarget.querySelectorAll(
        "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"
      ),
    ];

    if (!focusables.length) {
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  <template>
    <div
      class="split-view-linker__backdrop"
      aria-hidden="true"
      data-sidebar-keep-open="true"
      {{on "click" this.close}}
    ></div>

    <div
      class="split-view-linker__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="split-view-linker-panel-title"
      tabindex="-1"
      data-sidebar-keep-open="true"
      {{on "click" this.stopClickPropagation}}
      {{didInsert this.position}}
      {{willDestroy this.cleanup}}
      {{on "keydown" this.onKeydown}}
    >
      <header class="split-view-linker__header">
        <div
          class="split-view-linker__heading split-view-linker__heading--{{this.statusTone}}"
        >
          {{dIcon this.state.iconName}}
          <h2 id="split-view-linker-panel-title">
            {{i18n (themePrefix "split_view_linker.title")}}
          </h2>
        </div>

        <DButton
          class="btn-flat split-view-linker__close"
          @icon="xmark"
            data-sidebar-keep-open="true"
          @translatedTitle={{i18n (themePrefix "split_view_linker.close")}}
          @ariaLabel={{themePrefix "split_view_linker.close"}}
          @action={{this.close}}
        />
      </header>

      <p class="split-view-linker__description">{{this.description}}</p>

      {{#if this.showStatus}}
        <div
          class="split-view-linker__status split-view-linker__status--{{this.statusTone}}"
          role="status"
          {{on "click" this.flashPeerIdentity}}
        >
          <span>{{this.statusText}}</span>
        </div>
      {{/if}}


      {{#if this.showHidden}}
        <p class="split-view-linker__status-note">
          {{this.hiddenText}}
        </p>
      {{/if}}

      {{#if this.notice}}
        <p class="split-view-linker__notice" role="status">
          {{this.notice.text}}
        </p>
      {{/if}}

      <div class="split-view-linker__actions">
        {{#if this.canStart}}
          <DButton
            class="btn-primary split-view-linker__action"
            @icon="link"
            @translatedLabel={{i18n (themePrefix "split_view_linker.start")}}
            data-sidebar-keep-open="true"
            @action={{this.state.startOffer}}
            data-autofocus
          />
        {{/if}}

        {{#if this.canCancel}}
          <DButton
            class="btn-default split-view-linker__action"
            @icon="xmark"
            data-sidebar-keep-open="true"
            @translatedLabel={{i18n
              (themePrefix "split_view_linker.cancel_request")
            }}
            @action={{this.state.cancelOffer}}
            data-autofocus
          />
        {{/if}}

        {{#if this.canDisconnect}}
          <DButton
            class="btn-danger split-view-linker__action"
            @icon="link-slash"
            @translatedLabel={{i18n (themePrefix "split_view_linker.disconnect")}}
            data-sidebar-keep-open="true"
            @action={{this.state.disconnect}}
            data-autofocus
          />
        {{/if}}

        {{#if this.canRePair}}
          <DButton
            class="btn-default split-view-linker__action"
            @icon="arrows-rotate"
            @translatedLabel={{i18n (themePrefix "split_view_linker.re_pair")}}
            data-sidebar-keep-open="true"
            @action={{this.state.rePair}}
          />
        {{/if}}
      </div>
    </div>
  </template>
}
