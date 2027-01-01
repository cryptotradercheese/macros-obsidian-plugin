import { Platform } from 'obsidian';
import { DOMUtils } from './DOMUtils';
import MacrosPlugin from '@/main';

// Global tooltip element and tracking variables
let tooltipEl: HTMLDivElement | null = null;
let mutationObserver: MutationObserver | null = null;
let pluginInstance: MacrosPlugin | null = null;
let isMobileDevice = false;

// Use Obsidian's Platform.isMobile so touchscreen laptops aren't treated as mobile
function detectMobileDevice(): boolean {
  return Platform.isMobile;
}

const boundTooltipElements = new WeakSet<HTMLElement>();

function ensureTooltipEl(targetDoc?: Document): HTMLDivElement {
  const doc = targetDoc || activeDocument;
  if (!tooltipEl || !tooltipEl.isConnected || tooltipEl.ownerDocument !== doc) {
    if (tooltipEl && tooltipEl.parentNode) {
      tooltipEl.parentNode.removeChild(tooltipEl);
    }
    tooltipEl = doc.body.createDiv({ cls: 'macro-tooltip macro-tooltip-hidden' });
    tooltipEl.setCssProps({ '--x': '-9999px', '--y': '-9999px' });
  }
  if (!boundTooltipElements.has(tooltipEl)) {
    boundTooltipElements.add(tooltipEl);
    const el = tooltipEl;
    el.addEventListener('mouseenter', () => {
      if (!isMobileDevice) {
        TooltipManager.cancelPendingHide();
        el.classList.add('tooltip-visible');
      }
    });
    el.addEventListener('mouseleave', () => {
      if (!isMobileDevice) {
        TooltipManager.hide();
      }
    });
  }
  return tooltipEl;
}

export class TooltipManager {
  // Simple state tracking
  private static isActive = false;
  private static activeTarget: HTMLElement | null = null;
  private static activeContent = '';

  // Tracked timers for delayed show/hide/fade-out
  private static timer: number | null = null;
  private static fadeOutTimer: number | null = null;
  private static mobileHideTimer: number | null = null;

  // Simplified constants
  private static readonly SHOW_DELAY = 100;
  private static readonly HIDE_DELAY = 200;

  static initGlobalTooltipSystem(plugin: MacrosPlugin): void {
    // Store plugin instance for later use
    pluginInstance = plugin;

    // Update mobile detection on resize
    isMobileDevice = detectMobileDevice();

    ensureTooltipEl();

    // Global event listeners
    plugin.registerDomEvent(activeDocument, 'visibilitychange', () => {
      if (activeDocument.hidden) TooltipManager.forceHide();
    });

    plugin.registerDomEvent(window, 'resize', () => {
      TooltipManager.forceHide();
      isMobileDevice = detectMobileDevice();
    });

    plugin.registerDomEvent(window, 'beforeunload', () => {
      TooltipManager.forceHide();
    });

    // Mobile: Hide tooltip when scrolling
    plugin.registerDomEvent(
      window,
      'scroll',
      () => {
        if (isMobileDevice) {
          TooltipManager.forceHide();
        }
      },
      { passive: true }
    );

    // DOM mutation observer: only hide if the active tooltip's target was detached
    if (mutationObserver) {
      mutationObserver.disconnect();
    }

    mutationObserver = new MutationObserver(() => {
      if (
        TooltipManager.isActive &&
        (!TooltipManager.activeTarget || !TooltipManager.activeTarget.isConnected)
      ) {
        TooltipManager.forceHide();
      }
    });

    const root = activeDocument.querySelector('.workspace') || activeDocument.body;
    mutationObserver.observe(root, { childList: true, subtree: true });
  }

  static cancelPendingHide(): void {
    if (TooltipManager.timer !== null) {
      window.clearTimeout(TooltipManager.timer);
      TooltipManager.timer = null;
    }
    if (TooltipManager.fadeOutTimer !== null) {
      window.clearTimeout(TooltipManager.fadeOutTimer);
      TooltipManager.fadeOutTimer = null;
    }
  }

  static cleanup(): void {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }

    if (TooltipManager.timer !== null) {
      window.clearTimeout(TooltipManager.timer);
      TooltipManager.timer = null;
    }

    if (TooltipManager.fadeOutTimer !== null) {
      window.clearTimeout(TooltipManager.fadeOutTimer);
      TooltipManager.fadeOutTimer = null;
    }

    if (TooltipManager.mobileHideTimer !== null) {
      window.clearTimeout(TooltipManager.mobileHideTimer);
      TooltipManager.mobileHideTimer = null;
    }

    if (tooltipEl && tooltipEl.parentNode) {
      tooltipEl.parentNode.removeChild(tooltipEl);
      tooltipEl = null;
    }

    TooltipManager.isActive = false;
    TooltipManager.activeTarget = null;
    TooltipManager.activeContent = '';
    pluginInstance = null;
  }

  static show(targetEl: HTMLElement, text: string): void {
    if (pluginInstance?.settings.disableTooltips) {
      TooltipManager.forceHide();
      return;
    }

    // Clear any existing show/hide/fade-out timers so rapid moves don't cancel the next tooltip
    if (TooltipManager.timer !== null) {
      window.clearTimeout(TooltipManager.timer);
      TooltipManager.timer = null;
    }

    if (TooltipManager.fadeOutTimer !== null) {
      window.clearTimeout(TooltipManager.fadeOutTimer);
      TooltipManager.fadeOutTimer = null;
    }

    if (TooltipManager.mobileHideTimer !== null) {
      window.clearTimeout(TooltipManager.mobileHideTimer);
      TooltipManager.mobileHideTimer = null;
    }

    TooltipManager.activeTarget = targetEl;
    TooltipManager.activeContent = text;

    // Show immediately on mobile, with delay on desktop
    const delay = isMobileDevice ? 0 : TooltipManager.SHOW_DELAY;

    TooltipManager.timer = window.setTimeout(() => {
      TooltipManager.displayTooltip();
      TooltipManager.timer = null;
    }, delay);
  }

  private static displayTooltip(): void {
    if (
      !TooltipManager.activeTarget ||
      !TooltipManager.activeTarget.isConnected ||
      !TooltipManager.activeContent
    ) {
      return;
    }

    const targetEl = TooltipManager.activeTarget;
    const targetDoc = targetEl.ownerDocument || activeDocument;
    const view = targetDoc.defaultView || activeWindow || window;
    const el = ensureTooltipEl(targetDoc);

    // Reset classes
    el.classList.remove('tooltip-visible');
    el.classList.add('macro-tooltip-hidden');

    // Set content
    el.textContent = TooltipManager.activeContent;

    // `.macro-tooltip` is `position: fixed`, so use viewport coordinates (no window.scrollX/Y)
    const rect = targetEl.getBoundingClientRect();
    let x = rect.left + rect.width / 2;
    let y = rect.bottom + 12;

    if (isMobileDevice) {
      el.classList.add('macro-tooltip-mobile');

      const obsidianApp = targetDoc.querySelector('.app-container') || targetDoc.body;
      const appRect = obsidianApp.getBoundingClientRect();
      const bottomOffset = 120;
      y = appRect.bottom - bottomOffset;
      x = appRect.left + appRect.width / 2;

      const tooltipWidth = 240;
      x = Math.max(tooltipWidth / 2 + 10, Math.min(view.innerWidth - tooltipWidth / 2 - 10, x));
      y = Math.min(view.innerHeight - 50, y);
    } else {
      el.classList.remove('macro-tooltip-mobile');
      // Clamp desktop tooltip inside viewport bounds
      const estimatedHalfWidth = Math.min(
        140,
        Math.max(60, TooltipManager.activeContent.length * 3.5)
      );
      x = Math.max(estimatedHalfWidth + 12, Math.min(view.innerWidth - estimatedHalfWidth - 12, x));
      if (y + 48 > view.innerHeight) {
        y = Math.max(12, rect.top - 40);
      }
    }

    // Set position
    DOMUtils.setCSSProperty(el, '--x', `${x}px`);
    DOMUtils.setCSSProperty(el, '--y', `${y}px`);

    // Show tooltip
    el.classList.remove('macro-tooltip-hidden');
    el.classList.add('macro-tooltip-positioned');

    // Force reflow
    void el.offsetWidth;

    el.classList.add('tooltip-visible');
    TooltipManager.isActive = true;

    // Auto-hide on mobile after 3 seconds
    if (isMobileDevice) {
      TooltipManager.mobileHideTimer = window.setTimeout(() => {
        TooltipManager.forceHide();
      }, 3000);
    }
  }

  static hide(): void {
    if (TooltipManager.timer !== null) {
      window.clearTimeout(TooltipManager.timer);
      TooltipManager.timer = null;
    }

    if (!TooltipManager.isActive) return;

    // Hide immediately on mobile
    const hideDelay = isMobileDevice ? 0 : TooltipManager.HIDE_DELAY;

    TooltipManager.timer = window.setTimeout(() => {
      TooltipManager.hideTooltip();
      TooltipManager.timer = null;
    }, hideDelay);
  }

  private static hideTooltip(): void {
    const el = tooltipEl;
    if (!el) {
      TooltipManager.isActive = false;
      TooltipManager.activeTarget = null;
      TooltipManager.activeContent = '';
      return;
    }

    el.classList.remove('tooltip-visible');

    if (TooltipManager.fadeOutTimer !== null) {
      window.clearTimeout(TooltipManager.fadeOutTimer);
    }
    TooltipManager.fadeOutTimer = window.setTimeout(() => {
      TooltipManager.fadeOutTimer = null;
      if (!el.classList.contains('tooltip-visible')) {
        el.classList.add('macro-tooltip-hidden');
        el.classList.remove('macro-tooltip-positioned');
        el.classList.remove('macro-tooltip-mobile');
        DOMUtils.setCSSProperty(el, '--x', `-9999px`);
        DOMUtils.setCSSProperty(el, '--y', `-9999px`);
        el.textContent = '';

        TooltipManager.isActive = false;
        TooltipManager.activeTarget = null;
        TooltipManager.activeContent = '';
      }
    }, 150);
  }

  static forceHide(): void {
    if (TooltipManager.timer !== null) {
      window.clearTimeout(TooltipManager.timer);
      TooltipManager.timer = null;
    }

    if (TooltipManager.fadeOutTimer !== null) {
      window.clearTimeout(TooltipManager.fadeOutTimer);
      TooltipManager.fadeOutTimer = null;
    }

    if (TooltipManager.mobileHideTimer !== null) {
      window.clearTimeout(TooltipManager.mobileHideTimer);
      TooltipManager.mobileHideTimer = null;
    }

    const el = tooltipEl;
    if (el) {
      el.classList.remove('tooltip-visible');
      el.classList.remove('macro-tooltip-mobile');
      el.classList.add('macro-tooltip-hidden');
      el.classList.remove('macro-tooltip-positioned');

      DOMUtils.setCSSProperty(el, '--x', `-9999px`);
      DOMUtils.setCSSProperty(el, '--y', `-9999px`);
      el.textContent = '';
    }

    TooltipManager.isActive = false;
    TooltipManager.activeTarget = null;
    TooltipManager.activeContent = '';
  }
}

// Attach tooltip directly to the element so detached DOM elements can be GC'd cleanly
export function attachTooltip(targetEl: HTMLElement, tooltipContent: string): void {
  if (!pluginInstance) return;

  if (isMobileDevice) {
    targetEl.addEventListener('click', (e: Event) => {
      // Do not intercept clicks on interactive controls (inputs, buttons, editable cells)
      const targetNode = e.target as Node | null;
      const interactive =
        targetEl.matches(
          'input, button, a, .editable-quantity, .control-icon, .collapsible-header'
        ) ||
        (targetNode != null &&
          targetNode.instanceOf(Element) &&
          Boolean(targetNode.closest('input, button, a, .editable-quantity, .control-icon')));
      if (!interactive) {
        e.preventDefault();
        e.stopPropagation();
      }
      TooltipManager.show(targetEl, tooltipContent);
    });
  } else {
    targetEl.addEventListener('pointerenter', () => {
      TooltipManager.show(targetEl, tooltipContent);
    });

    targetEl.addEventListener('pointerleave', () => {
      TooltipManager.hide();
    });
  }
}

export function attachLazyTooltip(targetEl: HTMLElement, tooltipContent: string): void {
  attachTooltip(targetEl, tooltipContent);
}

export function safeAttachTooltip(
  targetEl: HTMLElement,
  tooltipContent: string,
  plugin: MacrosPlugin
): void {
  if (!pluginInstance) {
    pluginInstance = plugin;
    isMobileDevice = detectMobileDevice();
  }

  if (plugin.settings.disableTooltips) {
    return;
  }
  attachTooltip(targetEl, tooltipContent);
}
