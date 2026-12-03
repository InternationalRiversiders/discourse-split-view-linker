import Component from "@glimmer/component";
import { on } from "@ember/modifier";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import willDestroy from "@ember/render-modifiers/modifiers/will-destroy";
import { i18n } from "discourse-i18n";
import bodyClass from "discourse/helpers/body-class";
import DButton from "discourse/ui-kit/d-button";
import dIcon from "discourse/ui-kit/helpers/d-icon";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";
import SplitViewLinkerPanel from "./split-view-linker-panel";

export default class SplitViewLinkerOverlay extends Component {
  get state() {
    return splitViewLinker;
  }

  get offer() {
    return this.state.isVisible ? this.state.incomingOffer : null;
  }

  get toast() {
    return this.state.notice && !this.state.panelOpen
      ? this.state.notice
      : null;
  }

  get pending() {
    return this.state.pendingAccept;
  }

  get countdownToast() {
    if (this.state.panelOpen || !this.state.disconnectCountdown) {
      return null;
    }

    return i18n(themePrefix("split_view_linker.auto_disconnect_countdown"), {
      seconds: this.state.disconnectCountdown,
    });
  }

  get toastClass() {
    return this.countdownToast
      ? "split-view-linker__toast split-view-linker__toast--stacked"
      : "split-view-linker__toast";
  }

  get description() {
    return i18n(themePrefix("split_view_linker.overlay_description"), {
      title: this.offer?.masterTitle || "…",
    });
  }

  get warning() {
    if (this.state.mode === "paired" && this.state.pair) {
      const key =
        this.state.role === "master"
          ? "overlay_warning_paired_master"
          : "overlay_warning_paired_controlled";

      return i18n(themePrefix(`split_view_linker.${key}`), {
        title: this.state.peerTitle || "…",
      });
    }

    if (this.state.mode === "offering") {
      return i18n(themePrefix("split_view_linker.overlay_warning_offering"));
    }

    return null;
  }

  @action
  focusCard(element) {
    this.previousActive = document.activeElement;
    (element.querySelector("[data-autofocus]") || element).focus();
  }

  @action
  restoreFocus() {
    this.previousActive?.focus?.();
    this.previousActive = null;
  }

  @action
  onKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();

      if (!this.pending) {
        this.state.cancelIncomingOffer();
      }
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
    {{#if this.state.panelOpen}}
      <SplitViewLinkerPanel
        @anchor={{this.state.panelAnchor}}
        @onClose={{this.state.closePanel}}
      />
    {{/if}}

    {{#if this.state.identityFlash}}
      <div class="split-view-linker__identity" aria-hidden="true">
        {{dIcon this.state.iconName}}
      </div>
    {{/if}}

    {{#if this.toast}}
      <div class={{this.toastClass}} role="status" aria-live="polite">
        {{this.toast.text}}
      </div>
    {{/if}}

    {{#if this.countdownToast}}
      <div
        class="split-view-linker__toast split-view-linker__toast--countdown"
        role="timer"
      >{{this.countdownToast}}</div>
    {{/if}}

    {{#if this.offer}}
      {{bodyClass "split-view-linker--overlay-open"}}

      <div class="split-view-linker__overlay">
        <div
          class="split-view-linker__card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="split-view-linker-overlay-title"
          aria-describedby="split-view-linker-overlay-description"
          tabindex="-1"
          {{didInsert this.focusCard}}
          {{willDestroy this.restoreFocus}}
          {{on "keydown" this.onKeydown}}
        >
          <div class="split-view-linker__card-header">
            {{dIcon "link"}}
            <h2 id="split-view-linker-overlay-title">
              {{i18n (themePrefix "split_view_linker.overlay_title")}}
            </h2>
          </div>

          <p
            id="split-view-linker-overlay-description"
            class="split-view-linker__card-description"
          >{{this.description}}</p>

          {{#if this.warning}}
            <p class="split-view-linker__warning">{{this.warning}}</p>
          {{/if}}

          {{#if this.pending}}
            <p class="split-view-linker__pending" role="status">
              {{i18n (themePrefix "split_view_linker.overlay_pending")}}
            </p>
          {{/if}}

          <div class="split-view-linker__card-actions">
            <DButton
              class="btn-primary"
              @icon="link"
              @translatedLabel={{i18n (themePrefix "split_view_linker.accept")}}
              @action={{this.state.acceptOffer}}
              @disabled={{this.pending}}
              data-autofocus
            />

            <DButton
              class="btn-default"
              @translatedLabel={{i18n
                (themePrefix "split_view_linker.cancel_request")
              }}
              @action={{this.state.cancelIncomingOffer}}
              @disabled={{this.pending}}
            />
          </div>

        </div>
      </div>
    {{/if}}
  </template>
}
