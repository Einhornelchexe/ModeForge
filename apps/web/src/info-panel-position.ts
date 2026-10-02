export function placeInfoPanel(
  anchor: { left: number; top: number; right: number; bottom: number },
  panel: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 6,
  margin = 12,
): { left: number; top: number; placement: "below" | "above" } {
  const belowTop = anchor.bottom + gap;
  const roomAbove = anchor.top - margin;
  const roomBelow = viewport.height - margin - anchor.bottom;
  const placement = belowTop + panel.height > viewport.height - margin && roomAbove > roomBelow
    ? "above"
    : "below";

  const maxTop = Math.max(margin, viewport.height - margin - panel.height);
  const maxLeft = Math.max(margin, viewport.width - margin - panel.width);
  const top = placement === "above" ? anchor.top - gap - panel.height : belowTop;
  const left = anchor.left;

  return {
    left: Math.round(Math.max(margin, Math.min(left, maxLeft))),
    top: Math.round(Math.max(margin, Math.min(top, maxTop))),
    placement,
  };
}

export function infoPanelAction(
  trigger: "leave" | "viewport",
  state: { hovered: boolean; focusWithin: boolean },
): "keep" | "reset" | "reposition" {
  if (trigger === "leave") {
    return state.hovered || state.focusWithin ? "keep" : "reset";
  }
  return state.hovered || state.focusWithin ? "reposition" : "reset";
}

export function installInfoPanelPositioning(doc: Document = document): () => void {
  if (typeof window === "undefined") return () => {};

  const view = doc.defaultView ?? window;
  const positionedInfos = new Set<HTMLElement>();
  const pendingFrames = new Map<HTMLElement, number>();

  const cancelPendingFrame = (info: HTMLElement) => {
    const pendingFrame = pendingFrames.get(info);
    if (pendingFrame !== undefined) {
      view.cancelAnimationFrame(pendingFrame);
      pendingFrames.delete(info);
    }
  };

  const resetInfo = (info: HTMLElement) => {
    cancelPendingFrame(info);
    positionedInfos.delete(info);
    const panel = info.querySelector<HTMLElement>(".mf-info-panel");
    if (panel) {
      panel.classList.remove("mf-info-panel--fixed");
      panel.style.removeProperty("left");
      panel.style.removeProperty("top");
    }
  };

  const visibilityState = (info: HTMLElement) => {
    let focusWithin = false;
    try {
      focusWithin = info.matches(":focus-within");
    } catch {
      focusWithin = false;
    }
    return { hovered: info.matches(":hover"), focusWithin };
  };

  const positionInfo = (info: HTMLElement) => {
    const panel = info.querySelector<HTMLElement>(".mf-info-panel");
    const glyph = info.querySelector<HTMLElement>(".mf-info-glyph");
    if (!panel || !glyph) {
      resetInfo(info);
      return;
    }

    positionedInfos.add(info);
    panel.classList.add("mf-info-panel--fixed");
    cancelPendingFrame(info);
    let frame = 0;
    frame = view.requestAnimationFrame(() => {
      if (pendingFrames.get(info) === frame) pendingFrames.delete(info);
      if (!positionedInfos.has(info)) return;

      const currentPanel = info.querySelector<HTMLElement>(".mf-info-panel");
      const currentGlyph = info.querySelector<HTMLElement>(".mf-info-glyph");
      if (!currentPanel || !currentGlyph) {
        resetInfo(info);
        return;
      }

      const anchorRect = currentGlyph.getBoundingClientRect();
      const panelRect = currentPanel.getBoundingClientRect();
      const position = placeInfoPanel(
        anchorRect,
        { width: panelRect.width, height: panelRect.height },
        { width: view.innerWidth, height: view.innerHeight },
      );
      currentPanel.style.left = `${position.left}px`;
      currentPanel.style.top = `${position.top}px`;
    });
    pendingFrames.set(info, frame);
  };

  const infoFromEventTarget = (event: Event): HTMLElement | null => {
    const target = event.target;
    if (!(target instanceof view.Element)) return null;
    return target.closest<HTMLElement>(".mf-info");
  };

  const onEnter = (event: Event) => {
    const info = infoFromEventTarget(event);
    if (info) positionInfo(info);
  };

  const onLeave = (event: Event) => {
    const info = infoFromEventTarget(event);
    if (!info || !positionedInfos.has(info)) return;

    cancelPendingFrame(info);
    let frame = 0;
    frame = view.requestAnimationFrame(() => {
      if (pendingFrames.get(info) === frame) pendingFrames.delete(info);
      if (!positionedInfos.has(info)) return;

      const action = infoPanelAction("leave", visibilityState(info));
      if (action === "reset") resetInfo(info);
      else positionInfo(info);
    });
    pendingFrames.set(info, frame);
  };

  const onViewportChange = () => {
    for (const info of [...positionedInfos]) {
      const action = infoPanelAction("viewport", visibilityState(info));
      if (action === "reposition") positionInfo(info);
      else resetInfo(info);
    }
  };

  doc.addEventListener("mouseover", onEnter);
  doc.addEventListener("focusin", onEnter);
  doc.addEventListener("mouseout", onLeave);
  doc.addEventListener("focusout", onLeave);
  view.addEventListener("scroll", onViewportChange, true);
  view.addEventListener("resize", onViewportChange);

  return () => {
    doc.removeEventListener("mouseover", onEnter);
    doc.removeEventListener("focusin", onEnter);
    doc.removeEventListener("mouseout", onLeave);
    doc.removeEventListener("focusout", onLeave);
    view.removeEventListener("scroll", onViewportChange, true);
    view.removeEventListener("resize", onViewportChange);
    const infosToReset = new Set([...positionedInfos, ...pendingFrames.keys()]);
    for (const info of infosToReset) resetInfo(info);
  };
}
