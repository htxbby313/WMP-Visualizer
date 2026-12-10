export type VisualizerTextureKey =
  | 'electricNebula'
  | 'smokeCloud'
  | 'fireBase'
  | 'fireVeils'
  | 'earthDay'
  | 'earthNight'
  | 'earthClouds'
  | 'starsMap'
  | 'fractalSpiral'
  | 'liquidChrome'
  | 'chromeCells'
  | 'opticalWarp'
  | 'colorRings'
  | 'escherCubes'
  | 'escherPyramids';

export const VISUALIZER_TEXTURE_PATHS: Record<VisualizerTextureKey, string> = {
  electricNebula: '/assets/aistudio/smalltiled_electric_nebula_100784ab.jpg',
  smokeCloud: '/assets/aistudio/fire_dis4_717458d5.jpg',
  fireBase: '/assets/aistudio/fire_base_4b98aa0d.jpg',
  fireVeils: '/assets/aistudio/fire_dis5_82fe164d.jpg',
  earthDay: '/assets/aistudio/pano_earth_aa5f3d7c.jpg',
  earthNight: '/assets/aistudio/pano_earth_night_c9d95fc9.jpg',
  earthClouds: '/assets/aistudio/pano_earth_clouds_5aff1ed9.jpg',
  starsMap: '/assets/aistudio/pano_starsmap_aad17668.jpg',
  fractalSpiral: '/assets/aistudio/OctagonalRoach_1fe14532.jpg',
  liquidChrome: '/assets/aistudio/worms_43fc4b0c.jpg',
  chromeCells: '/assets/aistudio/Image415_4815995b.jpg',
  opticalWarp: '/assets/aistudio/bw3_70197f8b.jpg',
  colorRings: '/assets/aistudio/grad16_0f07794a.jpg',
  escherCubes: '/assets/aistudio/PEcubesBW_b9e60cab.jpg',
  escherPyramids: '/assets/aistudio/PEpyramid1_3744275d.jpg',
};

export interface SampledTextureBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

class VisualizerTextureBank {
  private images = new Map<VisualizerTextureKey, HTMLImageElement>();
  private ready = new Set<VisualizerTextureKey>();
  private buffers = new Map<VisualizerTextureKey, SampledTextureBuffer>();

  public getImage(key: VisualizerTextureKey): HTMLImageElement | null {
    if (this.ready.has(key)) {
      return this.images.get(key) ?? null;
    }
    if (!this.images.has(key) && typeof Image !== 'undefined') {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          this.ready.add(key);
        }
      };
      img.src = VISUALIZER_TEXTURE_PATHS[key];
      this.images.set(key, img);
    }
    return null;
  }

  public getBuffer(
    key: VisualizerTextureKey,
    targetWidth = 512,
    targetHeight = 256,
  ): SampledTextureBuffer | null {
    const existing = this.buffers.get(key);
    if (existing) return existing;

    const img = this.getImage(key);
    if (!img || typeof document === 'undefined') return null;

    const c = document.createElement('canvas');
    c.width = targetWidth;
    c.height = targetHeight;
    const cctx = c.getContext('2d', { willReadFrequently: true });
    if (!cctx) return null;

    cctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    try {
      const imgData = cctx.getImageData(0, 0, targetWidth, targetHeight);
      const buf: SampledTextureBuffer = {
        width: targetWidth,
        height: targetHeight,
        data: imgData.data,
      };
      this.buffers.set(key, buf);
      return buf;
    } catch {
      return null;
    }
  }
}

export const textureBank = new VisualizerTextureBank();
