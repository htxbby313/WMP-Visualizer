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
  | 'escherPyramids'
  | 'oiBeans'
  | 'oiCafeWall'
  | 'oiChess'
  | 'oiCurved1'
  | 'oiCurved2'
  | 'oiCurved3'
  | 'oiCurved4'
  | 'oiKametanjo'
  | 'oiParallel'
  | 'oiPoggendo'
  | 'peCubesColor'
  | 'peLosang'
  | 'peSticks1'
  | 'peSticks2'
  | 'vitriol'
  | 'prayerWheel'
  | 'eyeball'
  | 'heart'
  | 'bioCells'
  | 'clouds'
  | 'clouds2'
  | 'sky'
  | 'sunrise'
  | 'colors'
  | 'colors7'
  | 'smalltiledColors3'
  | 'grad'
  | 'grad2'
  | 'manyFish'
  | 'oneFish'
  | 'seaweed'
  | 'lichen'
  | 'moss1'
  | 'lizardScales'
  | 'ruin'
  | 'facade01'
  | 'devboxb'
  | 'kaite'
  | 'paper'
  | 'wrenches'
  | 'cartuneMask'
  | 'ensignMeat';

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
  oiBeans: '/assets/aistudio/OIbeans1_624e11b9.jpg',
  oiCafeWall: '/assets/aistudio/OIcafewall_fcd2a616.jpg',
  oiChess: '/assets/aistudio/OIchess1_c298fe3a.jpg',
  oiCurved1: '/assets/aistudio/OIcurved1_cecef2df.jpg',
  oiCurved2: '/assets/aistudio/OIcurved2_2d78ef82.jpg',
  oiCurved3: '/assets/aistudio/OIcurved3_1d73a837.jpg',
  oiCurved4: '/assets/aistudio/OIcurved4_7ff4448a.jpg',
  oiKametanjo: '/assets/aistudio/OIkametanjo_073cbc4c.jpg',
  oiParallel: '/assets/aistudio/OIparallel1_d2c44781.jpg',
  oiPoggendo: '/assets/aistudio/OIpoggendo_bd3af905.jpg',
  peCubesColor: '/assets/aistudio/PEcubes1_96292d8f.jpg',
  peLosang: '/assets/aistudio/PElosang1_5ace2e27.jpg',
  peSticks1: '/assets/aistudio/PEsticks1_eec44c21.jpg',
  peSticks2: '/assets/aistudio/PEsticks2_74f2ccd6.jpg',
  vitriol: '/assets/aistudio/VITRIOL_4c66d823.jpg',
  prayerWheel: '/assets/aistudio/prayerwheel_cf607c61.jpg',
  eyeball: '/assets/aistudio/eyeball_0c0c4c78.jpg',
  heart: '/assets/aistudio/heart_259e5122.jpg',
  bioCells: '/assets/aistudio/cells_73c63daf.jpg',
  clouds: '/assets/aistudio/clouds_f0f71860.jpg',
  clouds2: '/assets/aistudio/clouds2_6348bd19.jpg',
  sky: '/assets/aistudio/sky_49a86738.jpg',
  sunrise: '/assets/aistudio/sunrise_27c2f24e.jpg',
  colors: '/assets/aistudio/colors_db6854db.jpg',
  colors7: '/assets/aistudio/colors7_ff0ef0c6.jpg',
  smalltiledColors3: '/assets/aistudio/smalltiled_colors3_54ae6fbe.jpg',
  grad: '/assets/aistudio/grad_a1782e77.jpg',
  grad2: '/assets/aistudio/grad2_ab6307d6.jpg',
  manyFish: '/assets/aistudio/manyfish_57e7eb55.jpg',
  oneFish: '/assets/aistudio/onefish_39947686.jpg',
  seaweed: '/assets/aistudio/seaweed_9d65e653.jpg',
  lichen: '/assets/aistudio/lichen_37efb7a1.jpg',
  moss1: '/assets/aistudio/moss1_8f3f10ae.jpg',
  lizardScales: '/assets/aistudio/smalltiled_lizard_scales_ab00ccca.jpg',
  ruin: '/assets/aistudio/ruin_547ddf16.jpg',
  facade01: '/assets/aistudio/facade01_d2dd6468.jpg',
  devboxb: '/assets/aistudio/devboxb_b4227883.jpg',
  kaite: '/assets/aistudio/kaite_25a2555b.jpg',
  paper: '/assets/aistudio/paper_902feaef.jpg',
  wrenches: '/assets/aistudio/wrenches_e6355e3f.jpg',
  cartuneMask: '/assets/aistudio/cartunemask1_d9af2dc2.jpg',
  ensignMeat: '/assets/aistudio/smalltiled_ensign_meat_ebb72e58.jpg',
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
