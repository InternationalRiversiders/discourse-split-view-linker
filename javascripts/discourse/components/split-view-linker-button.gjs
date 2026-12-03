import Component from "@glimmer/component";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import { i18n } from "discourse-i18n";
import DButton from "discourse/ui-kit/d-button";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";

export default class SplitViewLinkerButton extends Component {
  triggerElement = null;

  get state() {
    return splitViewLinker;
  }

  get title() {
    if (this.state.mode === "paired") {
      return i18n(themePrefix("split_view_linker.button_title_paired"), {
        title: this.state.peerTitle || "…",
      });
    }

    if (this.state.mode === "offering") {
      return i18n(themePrefix("split_view_linker.button_title_offering"));
    }

    return i18n(themePrefix("split_view_linker.button_title"));
  }

  get triggerClass() {
    return [
      "btn-flat",
      "sidebar-footer-actions-button",
      "split-view-linker__trigger",
      `split-view-linker__trigger--${this.state.mode}`,
    ].join(" ");
  }

  get showBadge() {
    return this.state.mode !== "idle";
  }

  @action
  captureTrigger(element) {
    this.triggerElement = element;
    this.state.panelAnchor = element;
  }

  @action
  togglePanel() {
    this.state.panelOpen = !this.state.panelOpen;
  }

  willDestroy() {
    super.willDestroy(...arguments);

    if (this.state.panelAnchor === this.triggerElement) {
      this.state.panelOpen = false;
    }
  }

  <template>
    {{#if this.state.started}}
      <div class="split-view-linker" {{didInsert this.captureTrigger}}>
        <DButton
          @action={{this.togglePanel}}
          @icon="link"
          @translatedTitle={{this.title}}
          @ariaLabel={{themePrefix "split_view_linker.button_title"}}
          aria-haspopup="dialog"
          aria-expanded={{this.state.panelOpen}}
          class={{this.triggerClass}}
        />
        {{#if this.showBadge}}
          <span class="split-view-linker__badge" aria-hidden="true"></span>
        {{/if}}
      </div>
    {{/if}}
  </template>
}
