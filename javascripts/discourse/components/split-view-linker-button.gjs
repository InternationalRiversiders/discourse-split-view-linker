import Component from "@glimmer/component";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import DButton from "discourse/ui-kit/d-button";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";

export default class SplitViewLinkerButton extends Component {
  triggerElement = null;

  get state() {
    return splitViewLinker;
  }

  get title() {
    return this.state.triggerTitle;
  }

  get triggerClass() {
    return [
      "btn-flat",
      "sidebar-footer-actions-button",
      "split-view-linker__trigger",
      `split-view-linker__trigger--${this.state.linkState}`,
    ].join(" ");
  }

  @action
  captureTrigger(element) {
    this.triggerElement = element;
    this.state.panelAnchor = element;
  }

  @action
  togglePanel() {
    if (this.state.panelOpen) {
      this.state.closePanel();
      return;
    }

    this.state.panelAnchor = this.triggerElement;
    this.state.panelOpen = true;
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
          @icon={{this.state.iconName}}
          @translatedTitle={{this.title}}
          @ariaLabel={{themePrefix "split_view_linker.title"}}
          aria-haspopup="dialog"
          aria-expanded={{this.state.panelOpen}}
          data-sidebar-keep-open="true"
          class={{this.triggerClass}}
        />
      </div>
    {{/if}}
  </template>
}
