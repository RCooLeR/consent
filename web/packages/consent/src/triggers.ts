const openSelector = "[data-consent-open]";
const optOutSelector = "[data-consent-opt-out]";
const triggers = `${openSelector},${optOutSelector}`;
const focusable = "a[href],button,input,[tabindex]";
/** Elements which the browser already operates from the keyboard. */
const native = "button,input";

export interface PageTriggers {
  /** Applies the current state to the triggers on the page. */
  refresh(): void;
  destroy(): void;
}

/**
 * Connects host markup, such as footer links, to the consent controls. Listeners
 * are delegated, so markup added later works too. A trigger carries the hidden
 * attribute whenever it cannot act.
 */
export function mountTriggers(
  root: Document | HTMLElement,
  options: {
    state(): { active: boolean; optOut: boolean };
    open(source: HTMLElement): void;
    optOut(): void;
    /** Which triggers the page provides. */
    placed(open: boolean, optOut: boolean): void;
  },
): PageTriggers {
  function prepare(node: Element, visible: boolean): void {
    node.toggleAttribute("hidden", !visible);
    // A wrapper around a link or button must not become a second control.
    if (node.matches(native) || node.querySelector(focusable)) return;
    if (!node.hasAttribute("role")) node.setAttribute("role", "button");
    if (!node.matches("a[href]") && !node.hasAttribute("tabindex"))
      node.setAttribute("tabindex", "0");
  }
  function refresh(): void {
    const { active, optOut } = options.state();
    const openers = root.querySelectorAll(openSelector);
    const optOuts = root.querySelectorAll(optOutSelector);
    for (const node of openers) prepare(node, active);
    for (const node of optOuts) prepare(node, active && optOut);
    options.placed(openers.length > 0, optOuts.length > 0);
  }
  function click(event: Event): void {
    const target = event.target instanceof Element ? event.target : null;
    const node = target?.closest(triggers);
    // Without consent controls a link keeps its own destination.
    if (!target || !node || !root.contains(node) || !options.state().active) return;
    const { metaKey, ctrlKey, shiftKey, altKey } = event as MouseEvent;
    // A modified click keeps its usual meaning, such as opening a fallback page in a new tab.
    if (target.closest("a[href]") && (metaKey || ctrlKey || shiftKey || altKey)) return;
    event.preventDefault();
    if (node.matches(optOutSelector)) options.optOut();
    else
      options.open(
        (node.matches(focusable) ? node : (node.querySelector(focusable) ?? node)) as HTMLElement,
      );
  }
  /** Gives links and other elements the keyboard behaviour of a button. */
  function key(event: Event): void {
    const node = event.target;
    if (!(node instanceof HTMLElement) || !node.matches(triggers) || node.matches(native)) return;
    if (!options.state().active) return;
    const { key: pressed, repeat } = event as KeyboardEvent;
    if (pressed === " ") {
      // Prevent scrolling, and activate on release as a button does.
      event.preventDefault();
      if (event.type === "keyup") node.click();
    } else if (pressed === "Enter" && event.type === "keydown" && !node.matches("a[href]")) {
      event.preventDefault();
      if (!repeat) node.click();
    }
  }
  root.addEventListener("click", click);
  root.addEventListener("keydown", key);
  root.addEventListener("keyup", key);
  const observer = new MutationObserver(refresh);
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributeFilter: ["data-consent-open", "data-consent-opt-out"],
  });
  return {
    refresh,
    destroy() {
      observer.disconnect();
      root.removeEventListener("click", click);
      root.removeEventListener("keydown", key);
      root.removeEventListener("keyup", key);
      for (const node of root.querySelectorAll(triggers)) node.toggleAttribute("hidden", true);
    },
  };
}
