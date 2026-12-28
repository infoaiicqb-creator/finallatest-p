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

export interface FrameQualityAssessment {
  ready: boolean;
  faceCount: number;
  lightingOk: boolean;
  blurOk: boolean;
  centeredOk: boolean;
  distanceStatus: 'ok' | 'too_far' | 'too_close' | 'off_center' | 'missing';
  qualityOk: boolean;
  meanLuminance: number;
  sharpnessScore: number;
  normalizedBox: { x: number; y: number; width: number; height: number } | null;
  guidanceMessage: string;
}

let qualityCanvas: HTMLCanvasElement | null = null;

/**
 * Evaluates real lighting brightness, Laplacian edge sharpness (blur check),
 * face count, distance scale, and center alignment from a live video frame.
 */
export async function assessLiveFrameQuality(
  video: HTMLVideoElement | HTMLCanvasElement
): Promise<FrameQualityAssessment> {
  const ready = await ensureFastDetector();
  const vidW = (video as HTMLVideoElement).videoWidth || (video as HTMLCanvasElement).width || 0;
  const vidH = (video as HTMLVideoElement).videoHeight || (video as HTMLCanvasElement).height || 0;
  if (!vidW || !vidH) {
    return {
      ready,
      faceCount: 0,
      lightingOk: true,
      blurOk: true,
      centeredOk: false,
      distanceStatus: 'missing',
      qualityOk: false,
      meanLuminance: 0,
      sharpnessScore: 0,
      normalizedBox: null,
      guidanceMessage: 'Initializing camera…',
    };
  }

  // Downsample to 160x120 for fast luminance & Laplacian blur metrics
  if (!qualityCanvas && typeof document !== 'undefined') {
    qualityCanvas = document.createElement('canvas');
  }
  let meanLuminance = 120;
  let contrastStd = 35;
  let sharpnessScore = 30;

  if (qualityCanvas) {
    const sw = 160;
    const sh = 120;
    qualityCanvas.width = sw;
    qualityCanvas.height = sh;
    const qCtx = qualityCanvas.getContext('2d', { willReadFrequently: true });
    if (qCtx) {
      qCtx.drawImage(video as any, 0, 0, sw, sh);
      const imgData = qCtx.getImageData(0, 0, sw, sh).data;
      const luma = new Float32Array(sw * sh);
      let sum = 0;
      for (let i = 0, p = 0; i < imgData.length; i += 4, p += 1) {
        const y = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
        luma[p] = y;
        sum += y;
      }
      meanLuminance = sum / luma.length;

      let varSum = 0;
      for (let p = 0; p < luma.length; p += 1) {
        const d = luma[p] - meanLuminance;
        varSum += d * d;
      }
      contrastStd = Math.sqrt(varSum / luma.length);

      // Laplacian operator energy over center ROI (sharpness / blur detector)
      let lapSum = 0;
      let lapCount = 0;
      for (let row = 18; row < sh - 18; row += 2) {
        for (let col = 24; col < sw - 24; col += 2) {
          const idx = row * sw + col;
          const lap = Math.abs(
            4 * luma[idx] - luma[idx - 1] - luma[idx + 1] - luma[idx - sw] - luma[idx + sw]
          );
          lapSum += lap;
          lapCount += 1;
        }
      }
      sharpnessScore = lapCount > 0 ? lapSum / lapCount : 25;
    }
  }

  const lightingOk = meanLuminance >= 42 && meanLuminance <= 240 && contrastStd >= 14;
  const blurOk = sharpnessScore >= 7.5;

  if (!ready) {
    return {
      ready: false,
      faceCount: 0,
      lightingOk,
      blurOk,
      centeredOk: false,
      distanceStatus: 'missing',
      qualityOk: false,
      meanLuminance: Math.round(meanLuminance),
      sharpnessScore: Number(sharpnessScore.toFixed(1)),
      normalizedBox: null,
      guidanceMessage: 'Camera connected.',
    };
  }

  try {
    const faceapi = await getFaceApi();
    const detections = await faceapi.detectAllFaces(
      video as any,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.35 })
    );
    const faceCount = detections.length;

    if (faceCount === 0) {
      return {
        ready: true,
        faceCount: 0,
        lightingOk,
        blurOk,
        centeredOk: false,
        distanceStatus: 'missing',
        qualityOk: false,
        meanLuminance: Math.round(meanLuminance),
        sharpnessScore: Number(sharpnessScore.toFixed(1)),
        normalizedBox: null,
        guidanceMessage: !lightingOk ? 'Improve lighting.' : 'No face detected.',
      };
    }

    if (faceCount > 1) {
      return {
        ready: true,
        faceCount,
        lightingOk,
        blurOk,
        centeredOk: false,
        distanceStatus: 'off_center',
        qualityOk: false,
        meanLuminance: Math.round(meanLuminance),
        sharpnessScore: Number(sharpnessScore.toFixed(1)),
        normalizedBox: null,
        guidanceMessage: 'Multiple faces detected.',
      };
    }

    const b = detections[0].box;
    const normBox = {
      x: b.x / vidW,
      y: b.y / vidH,
      width: b.width / vidW,
      height: b.height / vidH,
    };
    const cx = normBox.x + normBox.width / 2;
    const cy = normBox.y + normBox.height / 2;

    let distanceStatus: FrameQualityAssessment['distanceStatus'] = 'ok';
    if (normBox.width < 0.14 || normBox.height < 0.18) {
      distanceStatus = 'too_far';
    } else if (normBox.width > 0.66 || normBox.height > 0.84) {
      distanceStatus = 'too_close';
    } else if (cx < 0.24 || cx > 0.76 || cy < 0.16 || cy > 0.84) {
      distanceStatus = 'off_center';
    }

    const centeredOk = distanceStatus === 'ok';
    const qualityOk = lightingOk && blurOk && centeredOk;

    let guidanceMessage = 'Face detected.';
    if (!lightingOk) guidanceMessage = 'Improve lighting.';
    else if (distanceStatus !== 'ok') guidanceMessage = 'Position your face correctly.';
    else if (!blurOk) guidanceMessage = 'Hold steady — image looks blurry.';

    return {
      ready: true,
      faceCount: 1,
      lightingOk,
      blurOk,
      centeredOk,
      distanceStatus,
      qualityOk,
      meanLuminance: Math.round(meanLuminance),
      sharpnessScore: Number(sharpnessScore.toFixed(1)),
      normalizedBox: normBox,
      guidanceMessage,
    };
  } catch {
    return {
      ready: true,
      faceCount: 0,
      lightingOk,
      blurOk,
      centeredOk: false,
      distanceStatus: 'missing',
      qualityOk: false,
      meanLuminance: Math.round(meanLuminance),
      sharpnessScore: Number(sharpnessScore.toFixed(1)),
      normalizedBox: null,
      guidanceMessage: 'No face detected.',
    };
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
