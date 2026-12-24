import { position } from './place';

describe('position', () => {
  const vw = 1000;
  const vh = 800;
  const pop = { width: 100, height: 40 };

  it('puts the popover on the asked side, centred on the anchor', () => {
    const at = position({ top: 100, left: 450, width: 100, height: 30 }, pop, 'bottom', vw, vh);
    expect(at).toEqual({ top: 136, left: 450, side: 'bottom' });
  });

  it('flips to the other side when the asked one would leave the viewport', () => {
    const at = position({ top: 760, left: 450, width: 100, height: 30 }, pop, 'bottom', vw, vh);
    expect(at.side).toBe('top');
    expect(at.top).toBe(760 - 6 - 40);
  });

  it('keeps the asked side when neither fits', () => {
    expect(position({ top: 10, left: 450, width: 100, height: 780 }, pop, 'top', vw, vh).side).toBe('top');
  });

  it('clamps to the viewport margin horizontally', () => {
    expect(position({ top: 100, left: 0, width: 20, height: 20 }, pop, 'bottom', vw, vh).left).toBe(8);
    expect(position({ top: 100, left: 990, width: 10, height: 20 }, pop, 'bottom', vw, vh).left).toBe(1000 - 8 - 100);
  });

  it('places beside the anchor for left and right', () => {
    const at = position({ top: 100, left: 100, width: 50, height: 40 }, pop, 'right', vw, vh);
    expect(at).toEqual({ top: 100, left: 156, side: 'right' });
    expect(position({ top: 100, left: 50, width: 50, height: 40 }, pop, 'left', vw, vh).side).toBe('right');
  });

  it('keeps inside a band (the content column) when one is given and wide enough', () => {
    const band = { left: 240, right: 1000 };
    expect(position({ top: 100, left: 230, width: 20, height: 20 }, pop, 'bottom', vw, vh, band).left).toBe(248);
    // Too narrow for the popover: the viewport alone applies.
    expect(position({ top: 100, left: 230, width: 20, height: 20 }, pop, 'bottom', vw, vh, { left: 240, right: 300 }).left).toBe(190);
  });
});
