export interface AnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface BoxSize {
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PopoverPlacement {
  left: number;
  top: number;
  placement: 'bottom' | 'top';
}

export interface PopoverPositionOptions {
  margin?: number;
  gap?: number;
}

/**
 * Pure viewport collision-avoidance positioning helper.
 * Prefers placing below the anchor; flips above when near the bottom edge;
 * clamps horizontally and vertically within viewport margins.
 */
export function computePopoverPosition(
  anchor: AnchorRect,
  popover: BoxSize,
  viewport: ViewportSize,
  options: PopoverPositionOptions = {},
): PopoverPlacement {
  const margin = options.margin ?? 12;
  const gap = options.gap ?? 8;

  const maxLeft = Math.max(margin, viewport.width - popover.width - margin);
  const left = Math.max(margin, Math.min(anchor.left, maxLeft));

  const belowTop = anchor.bottom + gap;
  const spaceBelow = viewport.height - margin - belowTop;
  const spaceAbove = anchor.top - gap - margin;

  let placement: 'bottom' | 'top' = 'bottom';
  let top = belowTop;

  if (popover.height > spaceBelow && (spaceAbove >= popover.height || spaceAbove > spaceBelow)) {
    placement = 'top';
    top = Math.max(margin, anchor.top - popover.height - gap);
  } else {
    const maxTop = Math.max(margin, viewport.height - popover.height - margin);
    top = Math.max(margin, Math.min(belowTop, maxTop));
  }

  return { left, top, placement };
}
