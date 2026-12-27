/**
 * Tipado mínimo de la Shape Detection API (BarcodeDetector).
 * No forma parte de lib.dom.d.ts en todas las versiones de TypeScript.
 */
type BarcodeDetectorFormat =
  | 'aztec'
  | 'code_128'
  | 'code_39'
  | 'code_93'
  | 'codabar'
  | 'data_matrix'
  | 'ean_13'
  | 'ean_8'
  | 'itf'
  | 'pdf417'
  | 'qr_code'
  | 'upc_a'
  | 'upc_e'
  | 'unknown'

interface DetectedBarcode {
  rawValue: string
  format: BarcodeDetectorFormat
  boundingBox: DOMRectReadOnly
  cornerPoints: ReadonlyArray<{ x: number; y: number }>
}

interface BarcodeDetectorOptions {
  formats?: BarcodeDetectorFormat[]
}

declare class BarcodeDetector {
  constructor(options?: BarcodeDetectorOptions)
  static getSupportedFormats(): Promise<BarcodeDetectorFormat[]>
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>
}

interface Window {
  BarcodeDetector?: typeof BarcodeDetector
}
