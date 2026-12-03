import Component from "@glimmer/component";
import { action } from "@ember/object";
import didInsert from "@ember/render-modifiers/modifiers/did-insert";
import didUpdate from "@ember/render-modifiers/modifiers/did-update";
import willDestroy from "@ember/render-modifiers/modifiers/will-destroy";
import DButton from "discourse/ui-kit/d-button";
import { themePrefix } from "virtual:theme";
import splitViewLinker from "../lib/split-view-linker";

// Mirrors the sidebar-footer trigger at the bottom-left corner of the main
// outlet while a pairing is active. The controlled pane needs it because its
// sidebar collapses on pairing; the controller gets the same shortcut.
export default class SplitViewLinkerFloating extends Component {
  element = null;
  resizeObserver = null;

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
  position(element) {
    this.element = element;
    this.resizeHandler = () => this.place();
    window.addEventListener("resize", this.resizeHandler);
    this.observeOutlet();
    this.place();
  }

  @action
  reposition() {
    this.observeOutlet();
    this.place();
  }

  @action
  cleanup() {
    window.removeEventListener("resize", this.resizeHandler);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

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

  observeOutlet() {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    const outlet = document.querySelector("#main-outlet");
    if (!outlet || typeof ResizeObserver === "undefined") {
      return;
    }

    this.resizeObserver = new ResizeObserver(() => this.place());
    this.resizeObserver.observe(outlet);
  }

  place() {
    const element = this.element;
    if (!element) {
      return;
    }

    const outlet = document.querySelector("#main-outlet");
    const rect = outlet?.getBoundingClientRect();

    if (!rect) {
      element.style.setProperty("--split-view-linker-left", "0px");
      element.style.setProperty("--split-view-linker-bottom", "0px");
      return;
    }

    // `#main-outlet` sits inside the padded `.wrap` grid, so its `rect.left`
    // includes the wrapper padding (and the sidebar gap). Subtract both to sit
    // in the gutter at the left edge of the main layout instead of on top of
    // the content. Without a sidebar this resolves to the page/edge of the
    // centred wrapper.
    const wrapper = outlet.parentElement;
    const wrapperStyle = wrapper ? getComputedStyle(wrapper) : null;
    const wrapperInset = wrapperStyle
      ? (parseFloat(wrapperStyle.paddingLeft) || 0) +
        (parseFloat(wrapperStyle.columnGap) || 0)
      : 0;

    const left = Math.max(0, rect.left - wrapperInset);
    const bottom = Math.max(0, window.innerHeight - rect.bottom);

    element.style.setProperty("--split-view-linker-left", `${left}px`);
    element.style.setProperty("--split-view-linker-bottom", `${bottom}px`);
  }

  <template>
    {{#if this.show}}
      <div
        class="split-view-linker__floating"
        {{didInsert this.position}}
        {{didUpdate this.reposition this.state.pageVersion}}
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
