type FaceApiModule = typeof import('@vladmandic/face-api');
type TfModule = typeof import('@tensorflow/tfjs');
type CocoSsdModule = typeof import('@tensorflow-models/coco-ssd');
type CocoObjectDetection = import('@tensorflow-models/coco-ssd').ObjectDetection;

const FACE_API_MODEL_URL = '/models/face-api';

let faceApiModulePromise: Promise<FaceApiModule> | null = null;
let tfModulePromise: Promise<TfModule> | null = null;
let cocoSsdModulePromise: Promise<CocoSsdModule> | null = null;

let faceModelsLoaded = false;
let faceModelsLoadingPromise: Promise<boolean> | null = null;
let detectorLoaded = false;
let detectorLoadingPromise: Promise<boolean> | null = null;
let personModel: CocoObjectDetection | null = null;
let personModelLoadingPromise: Promise<boolean> | null = null;
let lastInitError: string | null = null;

export interface LivePreviewDetection {
  faceCount: number;
  centered: boolean;
  ready: boolean;
}

async function getFaceApi(): Promise<FaceApiModule> {
  if (!faceApiModulePromise) {
    faceApiModulePromise = import('@vladmandic/face-api');
  }
  return faceApiModulePromise;
}

async function getTf(): Promise<TfModule> {
  if (!tfModulePromise) {
    tfModulePromise = import('@tensorflow/tfjs');
  }
  return tfModulePromise;
}

async function getCocoSsd(): Promise<CocoSsdModule> {
  if (!cocoSsdModulePromise) {
    cocoSsdModulePromise = import('@tensorflow-models/coco-ssd');
  }
  return cocoSsdModulePromise;
}

export interface ProctoringModelState {
  faceModelReady: boolean;
  personModelReady: boolean;
  error?: string | null;
}

export interface RoomFrameAnalysis {
  faceCount: number;
  personCount: number;
  effectivePeopleCount: number;
  faceVisible: boolean;
  multiplePersonsDetected: boolean;
  descriptors: Float32Array[];
  primaryBox?: { x: number; y: number; width: number; height: number } | null;
  aiModelLabel: string;
}

export interface FaceMatchResult {
  matched: boolean;
  distance: number;
  similarityPercent: number;
}

async function ensureFastDetector(): Promise<boolean> {
  if (detectorLoaded) return true;
  if (!detectorLoadingPromise) {
    detectorLoadingPromise = (async () => {
      try {
        const [tf, faceapi] = await Promise.all([getTf(), getFaceApi()]);
        await tf.ready().catch(() => {});
        await faceapi.nets.tinyFaceDetector.loadFromUri(FACE_API_MODEL_URL);
        detectorLoaded = true;
        return true;
      } catch (err: any) {
        lastInitError = err?.message || 'Failed to load fast face detector.';
        detectorLoaded = false;
        return false;
      } finally {
        if (!detectorLoaded) detectorLoadingPromise = null;
      }
    })();
  }
  return detectorLoadingPromise;
}

/**
 * Initialize genuine face detection/recognition (local weights) and optional coco-ssd person model.
 * Resolves immediately once face models are ready; COCO-SSD warms in the background without blocking startup.
 */
export async function initProctoringModels(): Promise<ProctoringModelState> {
  lastInitError = null;

  if (!faceModelsLoaded) {
    if (!faceModelsLoadingPromise) {
      faceModelsLoadingPromise = (async () => {
        try {
          const [tf, faceapi] = await Promise.all([getTf(), getFaceApi()]);
          await tf.ready().catch(() => {});
          await ensureFastDetector();
          await Promise.all([
            faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_API_MODEL_URL),
            faceapi.nets.faceRecognitionNet.loadFromUri(FACE_API_MODEL_URL),
          ]);
          faceModelsLoaded = true;
          return true;
        } catch (err: any) {
          lastInitError = err?.message || 'Failed to load AI face recognition models.';
          faceModelsLoaded = false;
          return false;
        } finally {
          if (!faceModelsLoaded) faceModelsLoadingPromise = null;
        }
      })();
    }
    await faceModelsLoadingPromise;
  }

  if (!personModel && !personModelLoadingPromise) {
    personModelLoadingPromise = (async () => {
      try {
        const [tf, cocoSsd] = await Promise.all([getTf(), getCocoSsd()]);
        await tf.ready().catch(() => {});
        personModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        return true;
      } catch {
        // Non-fatal: room monitoring continues transparently with face detection if TFHub/CDN is offline
        personModel = null;
        return false;
      }
    })();
  }

  return {
    faceModelReady: faceModelsLoaded,
    personModelReady: Boolean(personModel),
    error: lastInitError,
  };
}

/**
 * Silently warms AI proctoring weights in background before verification modal opens.
 */
export function preloadProctoringAssets(): void {
  void ensureFastDetector();
  void initProctoringModels();
}

/**
 * Ultra-fast (~12ms) live webcam preview detection using TinyFaceDetector only (160px input).
 */
export async function detectLiveFacePreview(
  input: HTMLVideoElement | HTMLCanvasElement
): Promise<LivePreviewDetection> {
  const ready = await ensureFastDetector();
  if (!ready) return { faceCount: 0, centered: false, ready: false };

  try {
    const faceapi = await getFaceApi();
    const detections = await faceapi.detectAllFaces(
      input as any,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.35 })
    );
    const faceCount = detections.length;
    let centered = false;
    if (faceCount === 1 && detections[0]?.box) {
      const b = detections[0].box;
      const vidW = (input as HTMLVideoElement).videoWidth || (input as HTMLCanvasElement).width || 640;
      const vidH = (input as HTMLVideoElement).videoHeight || (input as HTMLCanvasElement).height || 480;
      const cx = (b.x + b.width / 2) / vidW;
      const cy = (b.y + b.height / 2) / vidH;
      centered = cx >= 0.22 && cx <= 0.78 && cy >= 0.15 && cy <= 0.85;
    }
    return { faceCount, centered, ready: true };
  } catch {
    return { faceCount: 0, centered: false, ready: false };
  }
}

export function getProctoringModelState(): ProctoringModelState {
  return {
    faceModelReady: faceModelsLoaded,
    personModelReady: Boolean(personModel),
    error: lastInitError,
  };
}

export async function analyzeFrameForProctoring(
  input: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement
): Promise<RoomFrameAnalysis> {
  if (!faceModelsLoaded) {
    await initProctoringModels();
  }

  let faceCount = 0;
  let descriptors: Float32Array[] = [];
  let primaryBox: { x: number; y: number; width: number; height: number } | null = null;

  if (faceModelsLoaded) {
    try {
      const faceapi = await getFaceApi();
      const detections = await faceapi
        .detectAllFaces(
          input as any,
          new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.35 })
        )
        .withFaceLandmarks(true)
        .withFaceDescriptors();

      faceCount = detections.length;
      descriptors = detections.map((d) => d.descriptor);
      if (detections[0]?.detection?.box) {
        const b = detections[0].detection.box;
        primaryBox = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
    } catch {
      faceCount = 0;
      descriptors = [];
    }
  }

  let personCount = faceCount;
  if (personModel) {
    try {
      const objs = await personModel.detect(input as any);
      const detectedPersons = objs.filter((o) => o.class === 'person' && o.score >= 0.48);
      personCount = Math.max(faceCount, detectedPersons.length);
    } catch {
      personCount = faceCount;
    }
  }

  const effectivePeopleCount = Math.max(faceCount, personCount);
  const aiModelLabel = faceModelsLoaded
    ? personModel
      ? 'TinyFaceDetector + 128D FaceRecognition + COCO-SSD'
      : 'TinyFaceDetector + 128D FaceRecognition'
    : 'Unavailable';

  return {
    faceCount,
    personCount,
    effectivePeopleCount,
    faceVisible: faceCount > 0,
    multiplePersonsDetected: effectivePeopleCount > 1,
    descriptors,
    primaryBox,
    aiModelLabel,
  };
}

export function compareFaceDescriptors(
  baselineDescriptor: Float32Array | number[],
  liveDescriptor: Float32Array | number[],
  maxDistanceThreshold: number = 0.62
): FaceMatchResult {
  const a = Array.from(baselineDescriptor || []);
  const b = Array.from(liveDescriptor || []);
  if (!a.length || a.length !== b.length) {
    return { matched: false, distance: 1, similarityPercent: 0 };
  }
  let sumSq = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = a[i] - b[i];
    sumSq += diff * diff;
  }
  const distance = Number(Math.sqrt(sumSq).toFixed(4));
  // Standard Dlib/FaceNet 128-D threshold: <= 0.60-0.62 indicates same person
  const matched = distance <= maxDistanceThreshold;
  const similarityPercent = Math.max(0, Math.min(100, Math.round((1 - Math.min(distance, 0.95) / 0.95) * 100)));
  return { matched, distance, similarityPercent };
}

export async function extractFaceFromImageUrl(
  imageUrl: string
): Promise<{ faceCount: number; descriptor: Float32Array | null }> {
  if (!imageUrl) return { faceCount: 0, descriptor: null };
  await initProctoringModels();
  if (!faceModelsLoaded) return { faceCount: 0, descriptor: null };

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = async () => {
      try {
        const res = await analyzeFrameForProctoring(img);
        resolve({
          faceCount: res.faceCount,
          descriptor: res.descriptors[0] || null,
        });
      } catch {
        resolve({ faceCount: 0, descriptor: null });
      }
    };
    img.onerror = () => resolve({ faceCount: 0, descriptor: null });
    img.src = imageUrl;
  });
}
