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

  get hint() {
    return i18n(themePrefix("split_view_linker.hint"));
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

  get showOffline() {
    return this.state.mode === "paired" && !this.state.peerOnline;
  }

  get showHidden() {
    return (
      this.state.mode === "paired" &&
      this.state.peerOnline &&
      !this.state.peerVisible
    );
  }

  get statusTone() {
    if (this.state.mode === "paired") {
      return this.state.peerOnline ? "linked" : "offline";
    }

    return this.state.mode === "offering" ? "waiting" : "idle";
  }

  get statusText() {
    if (this.state.mode === "offering") {
      return i18n(themePrefix("split_view_linker.status_offering"));
    }

    if (this.state.mode === "paired") {
      const key =
        this.state.role === "master" ? "status_master" : "status_controlled";

      return i18n(themePrefix(`split_view_linker.${key}`), {
        title: this.state.peerTitle || "…",
      });
    }

    return i18n(themePrefix("split_view_linker.status_idle"));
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
  close() {
    this.args.anchor?.querySelector("button")?.focus();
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
      {{on "click" this.close}}
    ></div>

    <div
      class="split-view-linker__panel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="split-view-linker-panel-title"
      tabindex="-1"
      {{didInsert this.position}}
      {{willDestroy this.cleanup}}
      {{on "keydown" this.onKeydown}}
    >
      <header class="split-view-linker__header">
        <div class="split-view-linker__heading">
          {{dIcon "link"}}
          <h2 id="split-view-linker-panel-title">
            {{i18n (themePrefix "split_view_linker.panel_title")}}
          </h2>
        </div>

        <DButton
          class="btn-flat split-view-linker__close"
          @icon="xmark"
          @translatedTitle={{i18n (themePrefix "split_view_linker.close")}}
          @ariaLabel={{themePrefix "split_view_linker.close"}}
          @action={{this.close}}
        />
      </header>

      <p class="split-view-linker__description">{{this.description}}</p>

      <div
        class="split-view-linker__status split-view-linker__status--{{this.statusTone}}"
        role="status"
      >
        <span class="split-view-linker__dot" aria-hidden="true"></span>
        <span>{{this.statusText}}</span>
      </div>

      {{#if this.showOffline}}
        <p class="split-view-linker__status-note">
          {{i18n (themePrefix "split_view_linker.status_offline")}}
        </p>
      {{/if}}

      {{#if this.showHidden}}
        <p class="split-view-linker__status-note">
          {{i18n (themePrefix "split_view_linker.status_hidden")}}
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
            @action={{this.state.startOffer}}
            data-autofocus
          />
        {{/if}}

        {{#if this.canCancel}}
          <DButton
            class="btn-default split-view-linker__action"
            @icon="xmark"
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
            @action={{this.state.disconnect}}
            data-autofocus
          />
        {{/if}}
      </div>

      <p class="split-view-linker__hint">{{this.hint}}</p>
    </div>
  </template>
}
