import { apiInitializer } from "discourse/lib/api";
import { settings } from "virtual:theme";
import SplitViewLinkerButton from "../components/split-view-linker-button";
import SplitViewLinkerFloating from "../components/split-view-linker-floating";
import SplitViewLinkerOverlay from "../components/split-view-linker-overlay";
import splitViewLinker from "../lib/split-view-linker";

export default apiInitializer((api) => {
  if (settings.split_view_linker_enabled === false) {
    return;
  }

  try {
    if (window.top !== window.self) {
      return;
    }
  } catch {
    return;
  }

  splitViewLinker.attachContainer(api.container);
  splitViewLinker.start();

  if (!splitViewLinker.started) {
    return;
  }

  api.renderInOutlet("sidebar-footer-actions", SplitViewLinkerButton);
  api.renderInOutlet("above-site-header", SplitViewLinkerOverlay);
  api.renderInOutlet("main-outlet-bottom", SplitViewLinkerFloating);

  api.onPageChange(() => splitViewLinker.onPageChange());

  api.registerBehaviorTransformer("topic-list-item-click", ({ context, next }) =>
    splitViewLinker.handleTopicListClick(context, next)
  );
});
