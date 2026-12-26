import * as faceapi from '@vladmandic/face-api';
import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';

const FACE_API_MODEL_URL = '/models/face-api';

let faceModelsLoaded = false;
let faceModelsLoadingPromise: Promise<boolean> | null = null;
let personModel: cocoSsd.ObjectDetection | null = null;
let personModelLoadingPromise: Promise<boolean> | null = null;
let lastInitError: string | null = null;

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

/**
 * Initialize genuine face detection/recognition (local weights) and optional coco-ssd person model.
 * Never fabricates "active" status if a model fails to load.
 */
export async function initProctoringModels(): Promise<ProctoringModelState> {
  lastInitError = null;

  if (!faceModelsLoaded) {
    if (!faceModelsLoadingPromise) {
      faceModelsLoadingPromise = (async () => {
        try {
          await tf.ready().catch(() => {});
          await Promise.all([
            faceapi.nets.tinyFaceDetector.loadFromUri(FACE_API_MODEL_URL),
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
  if (personModelLoadingPromise) {
    await Promise.race([
      personModelLoadingPromise,
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  }

  return {
    faceModelReady: faceModelsLoaded,
    personModelReady: Boolean(personModel),
    error: lastInitError,
  };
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
      const detections = await faceapi
        .detectAllFaces(
          input as any,
          new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 })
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
  const distance = Number(faceapi.euclideanDistance(a, b).toFixed(4));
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
