(function (root, factory) {
  const placePopover = factory();
  if (root) root.cgPlacePopover = placePopover;
  if (typeof module === "object" && module.exports) module.exports = placePopover;
})(typeof window !== "undefined" ? window : null, function () {
  return function cgPlacePopover(popover, anchor, options, win) {
    if (!popover || !anchor) return null;
    const opts = options || {};
    const browserWindow = win || (typeof window !== "undefined" ? window : globalThis);
    const doc = browserWindow.document || {};
    const docEl = doc.documentElement || {};
    const visual = browserWindow.visualViewport || null;
    const scrollX = Number(browserWindow.scrollX ?? browserWindow.pageXOffset ?? 0) || 0;
    const scrollY = Number(browserWindow.scrollY ?? browserWindow.pageYOffset ?? 0) || 0;
    const viewportLeft = scrollX + (visual ? Number(visual.offsetLeft) || 0 : 0);
    const viewportTop = scrollY + (visual ? Number(visual.offsetTop) || 0 : 0);
    const viewportWidth = Math.max(0, Number(visual && visual.width) || Number(docEl.clientWidth) || Number(browserWindow.innerWidth) || 0);
    const viewportHeight = Math.max(0, Number(visual && visual.height) || Number(docEl.clientHeight) || Number(browserWindow.innerHeight) || 0);
    const viewportRight = viewportLeft + viewportWidth;
    const viewportBottom = viewportTop + viewportHeight;
    const margin = Math.max(0, Number(opts.margin) || 8);
    const gap = Number.isFinite(Number(opts.gap)) ? Number(opts.gap) : 6;
    const rect = anchor.getBoundingClientRect();
    const anchorLeft = Number(rect.left) + scrollX;
    const anchorRight = Number(rect.right) + scrollX;
    const anchorTop = Number(rect.top) + scrollY;
    const anchorBottom = Number(rect.bottom) + scrollY;

    // Anchor menus in document coordinates. This avoids iOS Safari/WKWebView's
    // stale layout-viewport innerHeight and fixed-position visual-viewport offsets.
    popover.style.position = "absolute";
    popover.style.right = "auto";
    popover.style.bottom = "auto";
    popover.style.maxWidth = Math.max(0, viewportWidth - margin * 2) + "px";
    popover.style.maxHeight = Math.max(0, viewportHeight - margin * 2) + "px";
    popover.style.overflowY = "auto";

    const width = Number(popover.offsetWidth) || Number(popover.getBoundingClientRect().width) || 0;
    const naturalHeight = Number(popover.offsetHeight) || Number(popover.getBoundingClientRect().height) || 0;
    const maxLeft = Math.max(viewportLeft + margin, viewportRight - width - margin);
    const requestedLeft = opts.align === "left" ? anchorLeft : anchorRight - width;
    const left = Math.min(maxLeft, Math.max(viewportLeft + margin, requestedLeft));
    const belowSpace = Math.max(0, viewportBottom - margin - anchorBottom - gap);
    const aboveSpace = Math.max(0, anchorTop - gap - viewportTop - margin);

    let side;
    if (naturalHeight <= belowSpace) side = "below";
    else if (naturalHeight <= aboveSpace) side = "above";
    else side = belowSpace >= aboveSpace ? "below" : "above";

    const available = side === "below" ? belowSpace : aboveSpace;
    popover.style.maxHeight = Math.max(0, available) + "px";
    const height = Number(popover.offsetHeight) || naturalHeight;
    const top = side === "below"
      ? anchorBottom + gap
      : Math.max(viewportTop + margin, anchorTop - gap - height);

    popover.style.left = Math.round(left) + "px";
    popover.style.top = Math.round(top) + "px";
    return { left, top, side, maxHeight: available };
  };
});
