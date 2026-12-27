// Shared types: what the pages send to the 3D model route, and the lists of 3D models and picture models

// Input types
export type GenerationInput = 
  // fromText: the picture was made from a description (the words are in name)
  // more: the same object from up to three other sides
  | { type: 'image'; data: string; more?: string[]; preview?: string; name?: string; fromText?: boolean }
  | { type: 'text'; data: string };

// API Request/Response types
/** Image-to-3D models the app can switch between. Each runs on its own Modal GPU. */
export const ENGINES = {
  trellis2: { name: 'TRELLIS.2', reads: 'Meta DINOv3', env: 'MODAL_TRELLIS_URL' },
  trellis1: { name: 'TRELLIS v1', reads: 'DINOv2', env: 'MODAL_TRELLIS1_URL' },
  hunyuan: { name: 'Hunyuan3D-2.1', reads: 'Meta DINOv2', env: 'MODAL_HUNYUAN_URL' },
} as const;
export type Engine = keyof typeof ENGINES;
/** The one of them that can look at one object from several sides, and how many photos it takes. */
export const MANY: { engine: Engine; most: number } = { engine: 'trellis1', most: 4 };

/** Picture makers for descriptions. The person checks the picture before any 3D GPU time. */
export const PICTURE_ENGINES = {
  zimage: { name: 'Z-Image Turbo', where: 'Alibaba, on Modal', wait: 'seconds when warm, a few minutes from cold', env: 'MODAL_ZIMAGE_URL' },
  flux: { name: 'FLUX.1 [dev]', where: 'Black Forest Labs, on NVIDIA', wait: 'under 30 s', env: 'NVIDIA_API_KEY' },
} as const;
export type PictureEngine = keyof typeof PICTURE_ENGINES;

export interface GenerateModelRequest {
  type: 'image' | 'text';
  data: string; // base64 image or text prompt
  more?: string[]; // base64 photos of the same object from other sides, for the one model that reads several (MANY)
  quality?: 'draft' | 'high'; // TRELLIS.2 photos on Modal only
  engine?: Engine; // photos only; default trellis2
}

export interface GenerateModelResponse {
  success: boolean;
  model?: {
    data: string; // 3D model data (GLB format)
    format: 'glb';
  };
  error?: {
    message: string;
    code: string;
  };
}
