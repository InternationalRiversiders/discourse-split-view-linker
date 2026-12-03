import Component from "@glimmer/component";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import willDestroy from "@ember/render-modifiers/modifiers/will-destroy";
import DButton from "discourse/ui-kit/d-button";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";

// Portalled to `document.body` so the trigger is not affected by any
// Discourse layout container; CSS pins it to the bottom-left of the viewport.
export default class SplitViewLinkerFloating extends Component {
  element = null;
  clickHandler = null;

  get bodyElement() {
    return document.body;
  }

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
    // Anchor the panel to the button so the panel opens above the trigger.
    this.element = element.querySelector("button") ?? element;

    // The portal lives outside `#main`, Discourse's Ember root, so Ember's
    // delegated click handling does not reach it. Listen natively.
    this.clickHandler = (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.togglePanel();
    };
    this.element.addEventListener("click", this.clickHandler);

    this.pointerHandler = (event) => event.stopPropagation();
    this.element.addEventListener("pointerdown", this.pointerHandler);
  }

  @action
  cleanup() {
    this.element?.removeEventListener("click", this.clickHandler);
    this.element?.removeEventListener("pointerdown", this.pointerHandler);
    this.clickHandler = null;
    this.pointerHandler = null;

    if (this.state.panelAnchor === this.element) {
      this.state.panelOpen = false;
      this.state.panelAnchor = null;
    }

    this.element = null;
  }

  @action
  togglePanel() {
    if (this.state.panelOpen) {
      this.state.closePanel();
      return;
    }

    this.state.panelAnchor = this.element;
    this.state.panelOpen = true;
  }

  <template>
    {{#if this.show}}
      {{! insertBefore=null appends; without it in-element replaces body content. }}
      {{#in-element this.bodyElement insertBefore=null}}
        <div
          class="split-view-linker__floating"
          {{didInsert this.capture}}
          {{willDestroy this.cleanup}}
        >
          <DButton
            class={{this.triggerClass}}
            @icon={{this.state.iconName}}
            @translatedTitle={{this.title}}
            @ariaLabel={{themePrefix "split_view_linker.title"}}
            aria-haspopup="dialog"
            aria-expanded={{this.state.panelOpen}}
            data-sidebar-keep-open="true"
          />
        </div>
      {{/in-element}}
    {{/if}}
  </template>
}
