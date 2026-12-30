import {
  sampleRasterColor,
  type SketchRaster,
} from '@/src/components/features/sketches/sketchRaster';

/**
 * The eyedropper's read of a rasterized sketch: world point to bitmap pixel, hex padded.
 * `rasterizeSketch` itself needs a Skia surface, which the canvas screen tests exercise
 * through their mocked Skia; the sampling math is pure and pinned here.
 */
function raster(data: number[], scale = 2, width = 4, height = 3): SketchRaster {
  return { data: Uint8Array.from(data), width, height, scale };
}

describe('sampleRasterColor', () => {
  it('reads the pixel under the world point, scaled', () => {
    // 4x3 bitmap at 2px per world unit; pixel (2, 2) is pure green.
    const data = new Array(4 * 3 * 4).fill(0);
    const at = (2 * 4 + 2) * 4;
    data[at + 1] = 255;
    const bitmap = raster(data);

    expect(sampleRasterColor(bitmap, 1, 1)).toBe('#00ff00');
    // A point inside the same pixel reads the same colour, whatever the fraction.
    expect(sampleRasterColor(bitmap, 1.49, 1.01)).toBe('#00ff00');
    expect(sampleRasterColor(bitmap, 0, 0)).toBe('#000000');
  });

  it('pads each channel to two hex digits and rounds', () => {
    const bitmap = raster([10, 15, 255, 255], 1, 1, 1);

    expect(sampleRasterColor(bitmap, 0, 0)).toBe('#0a0fff');
  });

  it('refuses points outside the page on every side', () => {
    const bitmap = raster([0, 0, 0, 255], 1, 1, 1);

    expect(sampleRasterColor(bitmap, -0.1, 0)).toBeNull();
    expect(sampleRasterColor(bitmap, 0, -1)).toBeNull();
    expect(sampleRasterColor(bitmap, 1, 0)).toBeNull();
    expect(sampleRasterColor(bitmap, 0, 1)).toBeNull();
  });
});
