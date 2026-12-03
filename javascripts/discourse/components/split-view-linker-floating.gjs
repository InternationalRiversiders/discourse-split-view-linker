import Component from "@glimmer/component";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import willDestroy from "@ember/render-modifiers/modifiers/will-destroy";
import DButton from "discourse/ui-kit/d-button";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";

// Rendered from the `main-outlet-bottom` outlet, so CSS can anchor it to the
// main outlet. `position: sticky` keeps it at the lower-left corner of the
// content while scrolling; no JS layout measurement is involved.
export default class SplitViewLinkerFloating extends Component {
  element = null;

  get state() {
    return splitViewLinker;
  }

  get show() {
    return this.state.showFloatingTrigger;
  }

  get title() {
    return this.state.triggerTitle;
  }

  get triggerClass() {
    return [
      "btn-flat",
      "split-view-linker__floating-trigger",
      `split-view-linker__floating-trigger--${this.state.linkState}`,
    ].join(" ");
  }

  @action
  capture(element) {
    // Anchor the panel to the button, not the zero-height sticky wrapper, so
    // the panel opens above the trigger instead of on top of it.
    this.element = element.querySelector("button") ?? element;
  }

  @action
  cleanup() {
    if (this.state.panelAnchor === this.element) {
      this.state.panelOpen = false;
      this.state.panelAnchor = null;
    }

    this.element = null;
  }

  @action
  togglePanel() {
    if (!this.state.panelOpen) {
      this.state.panelAnchor = this.element;
    }

    this.state.panelOpen = !this.state.panelOpen;
  }

  <template>
    {{#if this.show}}
      <div
        class="split-view-linker__floating"
        {{didInsert this.capture}}
        {{willDestroy this.cleanup}}
      >
        <DButton
          class={{this.triggerClass}}
          @icon={{this.state.iconName}}
          @translatedTitle={{this.title}}
          @ariaLabel={{themePrefix "split_view_linker.button_title"}}
          @action={{this.togglePanel}}
          aria-haspopup="dialog"
          aria-expanded={{this.state.panelOpen}}
        />
      </div>
    {{/if}}
  </template>
}
