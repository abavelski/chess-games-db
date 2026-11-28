import {
  createRecognizer,
  flipPlacement,
  resolveOrientation,
  type BoardScanResult,
  type Recognizer,
} from '@scoriiu/fenshot';
import modelUrl from '@scoriiu/fenshot/model/chess-tiles-v2.onnx?url';
import wasmModuleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmBinaryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

export const SCREENSHOT_MAX_DIMENSION = 4096;
export const SCREENSHOT_MAX_AREA = 16 * 1024 * 1024;
export const SCREENSHOT_MAX_BYTES = 16 * 1024 * 1024;

let recognizer: Recognizer | undefined;

function getRecognizer() {
  recognizer ??= createRecognizer({
    modelUrl,
    wasmPaths: { mjs: wasmModuleUrl, wasm: wasmBinaryUrl },
  });
  return recognizer;
}

export async function recognizeEndgameScreenshot(source: Blob): Promise<BoardScanResult | null> {
  return getRecognizer().recognize(source);
}

export async function validateEndgameScreenshotImage(source: Blob): Promise<void> {
  if (source.size > SCREENSHOT_MAX_BYTES)
    throw new Error('Screenshot data is too large. Copy a smaller crop (maximum 16 MiB).');
  if (typeof createImageBitmap !== 'function') return;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(source);
    if (bitmap.width > SCREENSHOT_MAX_DIMENSION || bitmap.height > SCREENSHOT_MAX_DIMENSION ||
        bitmap.width * bitmap.height > SCREENSHOT_MAX_AREA)
      throw new Error('Screenshot is too large. Copy a smaller crop (maximum 4096×4096 and 16 megapixels).');
  } catch (error) {
    if (error instanceof Error && /too large/.test(error.message)) throw error;
    throw new Error('Could not read the screenshot image. Copy a PNG or JPEG chessboard screenshot and try again.');
  } finally {
    bitmap?.close();
  }
}

export function clipboardImageBytesToBlob(bytes: Uint8Array): Blob {
  const owned = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(owned).set(bytes);
  return new Blob([owned], { type: 'image/png' });
}

export { flipPlacement, resolveOrientation };
export type { BoardScanResult };
