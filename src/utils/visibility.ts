/**
 * Run `draw` once `el` is visible in the viewport with non-zero width.
 *
 * Why this exists: on a cold start, Obsidian restores the last open note and
 * runs markdown code-block processors while the leaf is still deferred/hidden
 * (width === 0) or while off-screen Reading Mode sections are far outside the
 * viewport. Drawing Chart.js while hidden or off-screen can leave canvases
 * blank. Note that an initially empty block container may have height === 0
 * until `draw` populates it, so we check `width > 0` and viewport intersection
 * rather than requiring `height > 0`.
 *
 * Returns a disposer that cancels pending observations.
 */
export function drawWhenVisible(el: HTMLElement, draw: () => void): () => void {
  const hasLayoutWidth = () =>
    el.isConnected && el.offsetParent !== null && el.getBoundingClientRect().width > 0;

  const isInViewportNow = () => {
    if (!hasLayoutWidth()) return false;
    const rect = el.getBoundingClientRect();
    const doc = el.ownerDocument;
    const win = doc?.defaultView || window;
    const viewHeight = win.innerHeight || doc?.documentElement?.clientHeight || 1000;
    const viewWidth = win.innerWidth || doc?.documentElement?.clientWidth || 1000;
    return rect.bottom >= 0 && rect.top <= viewHeight && rect.right >= 0 && rect.left <= viewWidth;
  };

  if (isInViewportNow()) {
    draw();
    return () => {};
  }

  const viewWin = el.ownerDocument?.defaultView || window;
  const IO = viewWin.IntersectionObserver;
  const RO = viewWin.ResizeObserver;

  let disposed = false;
  let observer: IntersectionObserver | null = null;
  let resizeObserver: ResizeObserver | null = null;

  const cleanup = () => {
    disposed = true;
    observer?.disconnect();
    resizeObserver?.disconnect();
    observer = null;
    resizeObserver = null;
  };

  if (typeof IO !== 'undefined') {
    observer = new IO((entries) => {
      if (disposed) return;
      for (const entry of entries) {
        if (entry.isIntersecting && hasLayoutWidth()) {
          cleanup();
          draw();
          return;
        }
      }
    });
    observer.observe(el);
  }

  if (typeof RO !== 'undefined') {
    resizeObserver = new RO(() => {
      if (disposed) return;
      if (isInViewportNow()) {
        cleanup();
        draw();
      }
    });
    resizeObserver.observe(el);
  }

  return cleanup;
}
