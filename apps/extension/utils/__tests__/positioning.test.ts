import { describe, expect, it } from 'vitest';
import { computePopoverPosition } from '../positioning';

describe('computePopoverPosition', () => {
  it('places popover below anchor when enough room exists', () => {
    const pos = computePopoverPosition(
      { left: 100, top: 80, right: 200, bottom: 100 },
      { width: 360, height: 240 },
      { width: 1280, height: 800 },
    );
    expect(pos).toEqual({ left: 100, top: 108, placement: 'bottom' });
  });

  it('flips above anchor when near the bottom viewport edge', () => {
    const pos = computePopoverPosition(
      { left: 200, top: 700, right: 320, bottom: 724 },
      { width: 360, height: 260 },
      { width: 1280, height: 800 },
    );
    expect(pos.placement).toBe('top');
    expect(pos.top).toBe(700 - 260 - 8);
    expect(pos.left).toBe(200);
  });

  it('clamps horizontally inside viewport margins near right and left edges', () => {
    const nearRight = computePopoverPosition(
      { left: 1180, top: 100, right: 1260, bottom: 120 },
      { width: 360, height: 200 },
      { width: 1280, height: 800 },
    );
    expect(nearRight.left).toBe(1280 - 360 - 12);

    const nearLeft = computePopoverPosition(
      { left: -20, top: 100, right: 40, bottom: 120 },
      { width: 360, height: 200 },
      { width: 1280, height: 800 },
    );
    expect(nearLeft.left).toBe(12);
  });

  it('clamps oversized popovers cleanly to the top margin', () => {
    const pos = computePopoverPosition(
      { left: 100, top: 300, right: 200, bottom: 320 },
      { width: 360, height: 900 },
      { width: 1280, height: 600 },
    );
    expect(pos.top).toBe(12);
  });
});
