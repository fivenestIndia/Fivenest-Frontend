// BUILD v20260906-r5 — FiveNest Studio Export Processing Modal
import React, { useState, useEffect, useRef, useImperativeHandle, forwardRef } from 'react';
import confetti from 'canvas-confetti';
import { 
  Play, Download, Sliders, Coins, QrCode, CheckCircle, AlertTriangle, 
  Loader2, X, Palette, Award, Save, Clock, Trash2, Edit2, CheckSquare, 
  Square, RefreshCw, FolderCheck, Sparkles, Layers, ArrowRight, Zap, Check, CheckCircle2, Package
} from 'lucide-react';
import JSZip from 'jszip';
import { supabase, fetchUserWallet } from '../../lib/supabaseClient';
import { fivenestLabelTagDataUrl } from '../../assets/labelTagBase64';
import { ExportProcessingModal } from './ExportProcessingModal';
import { recordBillingExport } from './billingSystem';
import { recordExportEvent } from '../../lib/exportTrackerService';
import { initiateRazorpayRecharge } from '../../lib/razorpayService';
import {
  loadFontBinaryIntoBrowser,
  dataUrlToArrayBuffer,
  resolveCanvasDisplayText,
  shouldPreserveShapedTextRun,
  splitCanvasGraphemes,
} from '../../lib/fontLoader';
import { SubscriptionModal } from './SubscriptionModal';
import { 
  getUserJerseyRate, 
  getSavedSubscription, 
  isSubscriptionActive
} from '../../lib/subscriptionPlans';
import { deductPromoBalance } from '../../lib/trialManager';
import {
  startVerifiedExportSession,
  checkpointVerifiedExportSession,
  completeVerifiedExportSession,
  refundIncompleteExportSession,
  triggerKeepaliveRefundOnExit,
  recoverCrashedExportSessions,
  type PendingExportHold
} from '../../lib/exportHoldService';
import { 
  getLocalPresets, 
  saveAdvancePreset, 
  updatePresetName, 
  deletePresetFromIndexedDB, 
  MAX_CLOUD_PRESETS, 
  isPresetValid, 
  formatTimeRemaining, 
  type DesignPresetItem 
} from '../../lib/presetsSyncService';

// ---- Export format utilities ----
type ExportFormat = 'jpg' | 'png' | 'tiff';
type ColorProfile = 'rgb' | 'cmyk';

/** Convert RGB pixel to CMYK approximation */
const rgbToCmyk = (r: number, g: number, b: number): [number, number, number, number] => {
  if (r === 0 && g === 0 && b === 0) return [0, 0, 0, 1];
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const k = 1 - Math.max(rn, gn, bn);
  const c = (1 - rn - k) / (1 - k);
  const m = (1 - gn - k) / (1 - k);
  const y = (1 - bn - k) / (1 - k);
  return [c, m, y, k];
};

/** Convert RGB canvas to PNG blob */
const canvasToPngBlob = (canvas: HTMLCanvasElement): Promise<Blob> => {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob || new Blob());
    }, 'image/png');
  });
};

/** Inject DPI into PNG blob via pHYs chunk (pixels per metre) */
const injectPngDpi = (blob: Blob, dpiValue: number): Promise<Blob> => {
  return new Promise((resolve) => {
    const ppm = Math.round(dpiValue / 0.0254); // pixels per metre
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const ab = e.target!.result as ArrayBuffer;
        const orig = new Uint8Array(ab);
        // Build pHYs chunk: 4 bytes type "pHYs", 4+4+1 = 9 bytes data, 4 bytes CRC
        const chunkData = new Uint8Array(9);
        const view = new DataView(chunkData.buffer);
        view.setUint32(0, ppm); // X pixels per unit
        view.setUint32(4, ppm); // Y pixels per unit
        chunkData[8] = 1; // unit: metre
        // CRC32 over "pHYs" + data
        const crcInput = new Uint8Array(13);
        crcInput.set([112, 72, 89, 115]); // "pHYs"
        crcInput.set(chunkData, 4);
        const crc = crc32(crcInput);
        const chunk = new Uint8Array(4 + 4 + 9 + 4);
        const cv = new DataView(chunk.buffer);
        cv.setUint32(0, 9); // chunk length
        chunk.set([112, 72, 89, 115], 4); // "pHYs"
        chunk.set(chunkData, 8);
        cv.setUint32(17, crc);
        // Insert after PNG signature (8 bytes) + IHDR chunk (4+4+13+4=25 bytes) = offset 33
        const insertAt = 33;
        const result = new Uint8Array(orig.length + chunk.length);
        result.set(orig.slice(0, insertAt));
        result.set(chunk, insertAt);
        result.set(orig.slice(insertAt), insertAt + chunk.length);
        resolve(new Blob([result], { type: 'image/png' }));
      } catch {
        resolve(blob);
      }
    };
    reader.onerror = () => resolve(blob);
    reader.readAsArrayBuffer(blob);
  });
};

/** Simple CRC32 for PNG chunk */
const crc32 = (data: Uint8Array): number => {
  let crc = 0xFFFFFFFF;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c;
  }
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
};

/** Encode canvas as minimal TIFF (baseline, uncompressed, RGB or CMYK) */
const canvasToTiffBlob = (canvas: HTMLCanvasElement, dpiValue: number, cmyk: boolean): Promise<Blob> => {
  return new Promise((resolve) => {
    try {
      const ctx = canvas.getContext('2d')!;
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const { data, width, height } = imgData;
      const samplesPerPixel = cmyk ? 4 : 3;
      const pixelCount = width * height;
      const stripData = new Uint8Array(pixelCount * samplesPerPixel);
      for (let i = 0; i < pixelCount; i++) {
        const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
        if (cmyk) {
          const [c, m, y, k] = rgbToCmyk(r, g, b);
          stripData[i * 4]     = Math.round(c * 255);
          stripData[i * 4 + 1] = Math.round(m * 255);
          stripData[i * 4 + 2] = Math.round(y * 255);
          stripData[i * 4 + 3] = Math.round(k * 255);
        } else {
          stripData[i * 3]     = r;
          stripData[i * 3 + 1] = g;
          stripData[i * 3 + 2] = b;
        }
      }
      // TIFF header: II (little endian), magic 42, offset to first IFD
      const ifdEntryCount = 12;
      const ifdOffset = 8;
      const ifdSize = 2 + ifdEntryCount * 12 + 4;
      const extraDataOffset = ifdOffset + ifdSize;
      // Extra data: BitsPerSample (3 or 4 SHORTs), XRes rational (2 LONGs), YRes rational
      const bpsSize = samplesPerPixel * 2;
      const resSize = 8; // rational = 2 * uint32
      const stripOffset = extraDataOffset + bpsSize + resSize * 2;
      const totalSize = stripOffset + stripData.length;
      const buf = new ArrayBuffer(totalSize);
      const v = new DataView(buf);
      const u = new Uint8Array(buf);
      // TIFF header
      v.setUint16(0, 0x4949, true); // 'II' little endian
      v.setUint16(2, 42, true);
      v.setUint32(4, ifdOffset, true);
      // IFD
      let p = ifdOffset;
      v.setUint16(p, ifdEntryCount, true); p += 2;
      const setEntry = (tag: number, type: number, count: number, valOrOffset: number) => {
        v.setUint16(p, tag, true);
        v.setUint16(p + 2, type, true);
        v.setUint32(p + 4, count, true);
        v.setUint32(p + 8, valOrOffset, true);
        p += 12;
      };
      setEntry(256, 4, 1, width);               // ImageWidth
      setEntry(257, 4, 1, height);              // ImageLength
      setEntry(258, 3, samplesPerPixel, bpsSize > 4 ? extraDataOffset : ((samplesPerPixel as number) === 1 ? 8 : 0x00080008)); // BitsPerSample
      setEntry(259, 3, 1, 1);                   // Compression: none
      setEntry(262, 3, 1, cmyk ? 5 : 2);        // PhotometricInterpretation: 5=CMYK, 2=RGB
      setEntry(278, 4, 1, height);              // RowsPerStrip
      setEntry(279, 4, 1, stripData.length);   // StripByteCounts
      setEntry(282, 5, 1, extraDataOffset + bpsSize);       // XResolution rational offset
      setEntry(283, 5, 1, extraDataOffset + bpsSize + resSize); // YResolution rational offset
      setEntry(284, 3, 1, 1);                   // PlanarConfig: chunky
      setEntry(296, 3, 1, 2);                   // ResolutionUnit: inch
      setEntry(273, 4, 1, stripOffset);         // StripOffsets
      v.setUint32(p, 0, true); // next IFD offset = 0 (none)
      // Write BitsPerSample values
      for (let i = 0; i < samplesPerPixel; i++) {
        v.setUint16(extraDataOffset + i * 2, 8, true);
      }
      // Write XRes and YRes rationals
      const resOff = extraDataOffset + bpsSize;
      v.setUint32(resOff, dpiValue, true);
      v.setUint32(resOff + 4, 1, true);
      v.setUint32(resOff + resSize, dpiValue, true);
      v.setUint32(resOff + resSize + 4, 1, true);
      // Write pixel data
      u.set(stripData, stripOffset);
      resolve(new Blob([buf], { type: 'image/tiff' }));
    } catch (e) {
      console.warn('TIFF encode error:', e);
      resolve(new Blob());
    }
  });
};

/** Get canvas blob in the selected format */
const getCanvasBlobForFormat = async (
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  profile: ColorProfile,
  dpi: number
): Promise<Blob> => {
  if (format === 'png') {
    let blob = await canvasToPngBlob(canvas);
    blob = await injectPngDpi(blob, dpi);
    return blob;
  }
  if (format === 'tiff') {
    return canvasToTiffBlob(canvas, dpi, profile === 'cmyk');
  }
  // Default: JPG
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else {
          const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
          const parts = dataUrl.split(',');
          const byteString = atob(parts[1]);
          const ab = new ArrayBuffer(byteString.length);
          const ia = new Uint8Array(ab);
          for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
          resolve(new Blob([ab], { type: 'image/jpeg' }));
        }
      }, 'image/jpeg', 0.92);
    } catch {
      resolve(new Blob());
    }
  });
};

const getCanvasBlob = (canvas: HTMLCanvasElement): Promise<Blob> => {
  return getCanvasBlobForFormat(canvas, 'jpg', 'rgb', 300);
};


const logoPathCyan = typeof Path2D !== 'undefined' ? new Path2D("M32.55,0l3.08,2.98c.82.79.83,2.1.03,2.91l-14.83,14.9c-1.88,1.98-2.2,4.93-.21,6.95l4.84,4.94,13.51-13.47,2.99,2.72c.8.73,1.1,2.2.22,3.09l-8.72,8.82c-1.7,1.72-2.03,4.58-.29,6.38l3.18,3.3-4.6,4.57-1.44-1.69-14.48-14.7c-3.92-3.98-3.89-10.64.04-14.63L32.55,0Z") : null;
const logoPathWhite = typeof Path2D !== 'undefined' ? new Path2D("M43.8,27.28c1.93-1.94,2.44-4.88.4-6.88l-4.99-4.88-13.44,13.22-2.84-2.54c-.35-.31-.94-.94-.94-1.63,0-.79.52-1.52.98-2.01l15.96-16.62,9.95,10.2c4.27,4.37,3.79,11.05-.3,15.32l-10.11,10.18-3.15-2.92c-.83-.88-.93-2,0-2.94l8.46-8.49h.02Z") : null;

const fivenestLogoImageInstance = new Image();
fivenestLogoImageInstance.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64.8 48.1"><path fill="#0acbf9" d="M32.55,0l3.08,2.98c.82.79.83,2.1.03,2.91l-14.83,14.9c-1.88,1.98-2.2,4.93-.21,6.95l4.84,4.94,13.51-13.47,2.99,2.72c.8.73,1.1,2.2.22,3.09l-8.72,8.82c-1.7,1.72-2.03,4.58-.29,6.38l3.18,3.3-4.6,4.57-1.44-1.69-14.48-14.7c-3.92-3.98-3.89-10.64.04-14.63L32.55,0Z"/><path fill="#ffffff" d="M43.8,27.28c1.93-1.94,2.44-4.88.4-6.88l-4.99-4.88-13.44,13.22-2.84-2.54c-.35-.31-.94-.94-.94-1.63,0-.79.52-1.52.98-2.01l15.96-16.62,9.95,10.2c4.27,4.37,3.79,11.05-.3,15.32l-10.11,10.18-3.15-2.92c-.83-.88-.93-2,0-2.94l8.46-8.49h.02Z"/></svg>`)}`;

const fivenestLabelTagImageInstance = new Image();
fivenestLabelTagImageInstance.src = fivenestLabelTagDataUrl;

const injectJPDpi = (blob: Blob, dpiValue: number): Promise<Blob> => {
  return new Promise((resolve) => {
    let resolved = false;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        resolve(blob);
      }
    }, 1000);

    const reader = new FileReader();
    reader.onload = (e) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      try {
        const buffer = e.target?.result as ArrayBuffer;
        if (!buffer) {
          resolve(blob);
          return;
        }
        const view = new DataView(buffer);
        
        if (view.byteLength < 2 || view.getUint16(0) !== 0xFFD8) {
          resolve(blob);
          return;
        }

        let offset = 2;
        let patched = false;

        while (offset < buffer.byteLength - 4) {
          const marker = view.getUint16(offset);
          if (marker === 0xFFE0) {
            if (view.getUint32(offset + 4) === 0x4A464946 && view.getUint8(offset + 8) === 0) {
              view.setUint8(offset + 11, 1);
              view.setUint16(offset + 12, dpiValue);
              view.setUint16(offset + 14, dpiValue);
              patched = true;
            }
            break;
          }
          if (marker === 0xFFDA || marker === 0xFFD9) break;
          const length = view.getUint16(offset + 2);
          offset += 2 + length;
        }

        if (!patched) {
          const newBuffer = new ArrayBuffer(buffer.byteLength + 18);
          const newView = new DataView(newBuffer);
          const oldBytes = new Uint8Array(buffer);

          newView.setUint16(0, 0xFFD8);
          newView.setUint16(2, 0xFFE0);
          newView.setUint16(4, 16);
          newView.setUint8(6, 0x4A);
          newView.setUint8(7, 0x46);
          newView.setUint8(8, 0x49);
          newView.setUint8(9, 0x46);
          newView.setUint8(10, 0x00);
          newView.setUint8(11, 1);
          newView.setUint8(12, 1);
          newView.setUint8(13, 1);
          newView.setUint16(14, dpiValue);
          newView.setUint16(16, dpiValue);
          newView.setUint8(18, 0);
          newView.setUint8(19, 0);

          new Uint8Array(newBuffer).set(oldBytes.subarray(2), 20);
          resolve(new Blob([newBuffer], { type: 'image/jpeg' }));
          return;
        }

        resolve(new Blob([buffer], { type: 'image/jpeg' }));
      } catch (err) {
        resolve(blob);
      }
    };
    reader.onerror = () => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      resolve(blob);
    };
    reader.readAsArrayBuffer(blob);
  });
};

const FIVENEST_LOGO_SVG_DATA_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64.8 48.1"><path fill="#0acbf9" d="M32.55,0l3.08,2.98c.82.79.83,2.1.03,2.91l-14.83,14.9c-1.88,1.98-2.2,4.93-.21,6.95l4.84,4.94,13.51-13.47,2.99,2.72c.8.73,1.1,2.2.22,3.09l-8.72,8.82c-1.7,1.72-2.03,4.58-.29,6.38l3.18,3.3-4.6,4.57-1.44-1.69-14.48-14.7c-3.92-3.98-3.89-10.64.04-14.63L32.55,0Z"/><path fill="#ffffff" d="M43.8,27.28c1.93-1.94,2.44-4.88.4-6.88l-4.99-4.88-13.44,13.22-2.84-2.54c-.35-.31-.94-.94-.94-1.63,0-.79.52-1.52.98-2.01l15.96-16.62,9.95,10.2c4.27,4.37,3.79,11.05-.3,15.32l-10.11,10.18-3.15-2.92c-.83-.88-.93-2,0-2.94l8.46-8.49h.02Z"/></svg>`)}`;

const globalImageCache: Record<string, HTMLImageElement> = {};

const loadImage = (url: string): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (url.startsWith('http://') || url.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }

    const timeoutMs = (url.startsWith('http://') || url.startsWith('https://')) ? 15000 : 3000;
    const timer = setTimeout(() => {
      reject(new Error(`Image load timeout for ${url}`));
    }, timeoutMs);

    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = (e) => {
      clearTimeout(timer);
      reject(e);
    };
    img.src = url;
  });
};

const getCachedImage = async (url: string): Promise<HTMLImageElement | null> => {
  if (!url) return null;
  if (globalImageCache[url]) return globalImageCache[url];
  try {
    const img = await loadImage(url);
    globalImageCache[url] = img;
    return img;
  } catch (e) {
    console.warn(`Failed to load image at ${url}:`, e);
    return null;
  }
};

import { 
  type SizeDatabase, 
  type CollarExportDimensions, 
  getCollarExportSizes 
} from './sizesDb';
import type { PlayerRecord, OrderMetadata } from './orderEntry';
import { sampleImageEdgeColor, type ArtDesignConfig, type TextConfig, type StrokeConfig, getEffectiveStrokes, getStrokeFillStyle } from './designer';

/** Helper to determine if a size falls into Youth range (18 to 30) for Collar sizing */
export const isYouthCollarSize = (sizeStr: string): boolean => {
  if (!sizeStr) return false;
  const clean = sizeStr.trim().toUpperCase();
  const digitsOnly = clean.replace(/[^0-9]/g, '');
  if (digitsOnly.length > 0) {
    const num = parseInt(digitsOnly, 10);
    if (!isNaN(num) && num >= 18 && num <= 30) {
      return true;
    }
    if (!isNaN(num) && num >= 32) {
      return false;
    }
  }
  return ['YS', 'YM', 'YL', 'YXL', 'YOUTH', 'KIDS', 'BOY', 'GIRL'].some(k => clean.includes(k));
};

/**
 * Global helper to strictly check whether any artwork / graphic images were uploaded in Step 1: Artwork.
 * System requires an uploaded image in at least one panel before allowing export.
 */
export const checkArtworkUploadStatus = (
  designConfig?: ArtDesignConfig | null, 
  metadata?: OrderMetadata | null
) => {
  const frontHasArtwork = Boolean(
    designConfig?.front?.uploadedFileUrl ||
    (designConfig?.front as any)?.uploadedFileNoLogoUrl ||
    metadata?.frontWithoutLogoUrl ||
    (designConfig?.front?.backgroundType === 'generate' && designConfig?.front?.generatedColor1) ||
    (designConfig?.front?.leftChestLogo?.enabled && designConfig?.front?.leftChestLogo?.uploadedUrl) ||
    (designConfig?.front?.rightChestLogo?.enabled && designConfig?.front?.rightChestLogo?.uploadedUrl) ||
    (designConfig?.front?.torsoLogo?.enabled && designConfig?.front?.torsoLogo?.uploadedUrl) ||
    (designConfig?.front?.bottomLeftLogo?.enabled && designConfig?.front?.bottomLeftLogo?.uploadedUrl)
  );

  const backHasArtwork = Boolean(
    designConfig?.back?.uploadedFileUrl ||
    (designConfig?.back?.backgroundType === 'generate' && designConfig?.back?.generatedColor1) ||
    (designConfig?.back?.leftChestLogo?.enabled && designConfig?.back?.leftChestLogo?.uploadedUrl) ||
    (designConfig?.back?.rightChestLogo?.enabled && designConfig?.back?.rightChestLogo?.uploadedUrl) ||
    (designConfig?.back?.torsoLogo?.enabled && designConfig?.back?.torsoLogo?.uploadedUrl)
  );

  const sleeveHasArtwork = Boolean(
    designConfig?.sleeveLeft?.uploadedFileUrl || 
    designConfig?.sleeveLeft?.uploadedFileHalfUrl || 
    designConfig?.sleeveLeft?.uploadedFileFullUrl || 
    designConfig?.sleeveRight?.uploadedFileUrl ||
    designConfig?.sleeveRight?.uploadedFileHalfUrl ||
    designConfig?.sleeveRight?.uploadedFileFullUrl ||
    (designConfig?.sleeveLeft?.backgroundType === 'generate' && designConfig?.sleeveLeft?.generatedStyle && designConfig?.sleeveLeft?.generatedStyle !== 'blank') ||
    (designConfig?.sleeveRight?.backgroundType === 'generate' && designConfig?.sleeveRight?.generatedStyle && designConfig?.sleeveRight?.generatedStyle !== 'blank') ||
    (designConfig?.trim?.sleeveStripe?.enabled === true && (designConfig?.trim?.sleeveStripe?.uploadedUrl || designConfig?.trim?.sleeveStripe?.color || designConfig?.trim?.sleeveStripe?.gradientStops))
  );

  const a4HasArtwork = Boolean(
    metadata?.a4BackPrint && designConfig?.a4Print?.uploadedFileUrl
  );

  const trimHasArtwork = Boolean(
    designConfig?.trim?.collar?.uploadedUrl ||
    designConfig?.trim?.placket?.uploadedUrl ||
    (designConfig?.trim?.sleeveStripe?.enabled === true && (designConfig?.trim?.sleeveStripe?.uploadedUrl || designConfig?.trim?.sleeveStripe?.color || designConfig?.trim?.sleeveStripe?.gradientStops))
  );

  const collarFile = designConfig?.collar?.uploadedFileUrl || designConfig?.trim?.collar?.uploadedUrl || null;
  const collarHasGenerated = Boolean(
    designConfig?.collar?.backgroundType === 'generate' && 
    designConfig?.collar?.generatedStyle && 
    designConfig?.collar?.generatedStyle !== 'blank'
  );
  const collarHasStripes = Boolean(designConfig?.collar?.stripes && designConfig?.collar?.stripes.length > 0);

  const collarHasArtwork = Boolean(collarFile || collarHasGenerated || collarHasStripes);

  const anyArtworkUploaded = frontHasArtwork || backHasArtwork || sleeveHasArtwork || a4HasArtwork || trimHasArtwork || collarHasArtwork;

  return {
    frontHasArtwork,
    backHasArtwork,
    sleeveHasArtwork,
    a4HasArtwork,
    trimHasArtwork,
    collarHasArtwork,
    anyArtworkUploaded,
  };
};

interface NestingViewProps {
  records: PlayerRecord[];
  onRecordsChange?: (records: PlayerRecord[]) => void;
  metadata: OrderMetadata;
  onMetadataChange?: (metadata: OrderMetadata) => void;
  sizeDB: SizeDatabase;
  designConfig: ArtDesignConfig;
  onDesignConfigChange?: (config: ArtDesignConfig) => void;
  currentUser: { email: string; name: string; balance: number } | null;
  testMode: boolean;
  onUserChange: (user: { email: string; name: string; balance: number } | null) => void;
  onOpenLogin: () => void;
  onGoToArtwork?: () => void;
}

interface PlacedItem {
  recordId: string;
  playerName: string;
  playerNum: string;
  panelType: 'front' | 'back' | 'sleeve-left' | 'sleeve-right' | 'sleeve-merged' | 'a4-print' | 'collar';
  size: string;
  w: number; // inches
  h: number; // inches
  x: number; // nested x in inches
  y: number; // nested y in inches
  rotated: boolean;
  sleeveType?: 'half' | 'full';
  isRaglan?: boolean;
  qty?: number;
  nameFont?: string;
  numberFont?: string;
  withoutLogoFront?: boolean;
  isMergedSleeve?: boolean;
}

interface NestingSheet {
  width: number; // roll width in inches
  height: number; // actual sheet height in inches
  items: PlacedItem[];
  efficiency: number;
}

// 2D Packer helper node for Node Splitting (Tightest Fit)
class PackNode {
  used = false;
  x = 0;
  y = 0;
  w = 0;
  h = 0;
  down: PackNode | null = null;
  right: PackNode | null = null;

  constructor(x: number, y: number, w: number, h: number) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
  }
}

export interface NestingViewHandle {
  exportRollPDF: () => Promise<void>;
  exportPanelsZip: () => Promise<void>;
  calculateCost: () => number;
  executePaymentWithWallet: () => Promise<void>;
  executePaymentWithUPI: () => void;
  isExporting: boolean;
  exportProgress: string;
  exportProgressPct: number;
}

export const NestingView = forwardRef<NestingViewHandle, NestingViewProps>(function NestingView({
  records,
  onRecordsChange,
  metadata,
  onMetadataChange,
  sizeDB,
  designConfig,
  onDesignConfigChange,
  currentUser,
  testMode,
  onUserChange,
  onOpenLogin,
  onGoToArtwork
}, ref) {
  const artworkStatus = checkArtworkUploadStatus(designConfig, metadata);
  const { anyArtworkUploaded, frontHasArtwork, backHasArtwork, sleeveHasArtwork, collarHasArtwork } = artworkStatus;
  const enableNesting = false; // Dedicated to Individual Panels (ZIP) Export format
  const setEnableNesting = (_val: boolean) => {};
  const [rollW, setRollW] = useState<number>(64);
  const [rollH, setRollH] = useState<number>(100); // Max paper height before page split
  const [itemGap, setItemGap] = useState<number>(0.25);
  const [tightestFit, setTightestFit] = useState<boolean>(true);
  const [rotateToFit, setRotateToFit] = useState<boolean>(true);
  const [dpi, setDpi] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('fivenest_pref_dpi');
      return saved ? JSON.parse(saved) : 300;
    } catch { return 300; }
  });
  const [exportFormat, setExportFormat] = useState<ExportFormat>(() => {
    try { return (localStorage.getItem('fivenest_pref_export_format') as ExportFormat) || 'jpg'; } catch { return 'jpg'; }
  });
  const [colorProfile, setColorProfile] = useState<ColorProfile>(() => {
    try { return (localStorage.getItem('fivenest_pref_color_profile') as ColorProfile) || 'rgb'; } catch { return 'rgb'; }
  });
  
  const [includeWatermarkLogo, setIncludeWatermarkLogo] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fivenest_pref_logo_watermark');
      return saved !== null ? JSON.parse(saved) : true;
    } catch (e) {
      return true;
    }
  });

  const [collarSizes, setCollarSizes] = useState<CollarExportDimensions>(() => getCollarExportSizes());
  const [exportCollar, setExportCollar] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fivenest_pref_export_collar');
      return saved !== null ? JSON.parse(saved) : true;
    } catch {
      return true;
    }
  });

  const toggleSublimationOption = (key: keyof OrderMetadata) => {
    if (onMetadataChange) {
      onMetadataChange({
        ...metadata,
        [key]: !metadata[key]
      });
    }
  };
  
  const [nestingSheets, setNestingSheets] = useState<NestingSheet[]>([]);
  const nestingSheetsRef = useRef<NestingSheet[]>([]);
  const [isNesting, setIsNesting] = useState<boolean>(false);

  interface PaymentSummaryInfo {
    mode: 'studio' | 'preset' | 'batch';
    title?: string;
    totalJerseys: number;
    quickSizeCount: number;
    billableUnits: number;
    isQuickSizeBilling: boolean;
    hasMixedModes?: boolean;
    a4Count: number;
    freePanelsCount: number;
    batchJobCount?: number;
    descLabel: string;
  }

  // Payment states
  const [showPaymentModal, setShowPaymentModal] = useState<boolean>(false);
  const [showSubscriptionModal, setShowSubscriptionModal] = useState<boolean>(false);
  const [paymentCost, setPaymentCost] = useState<number>(0);
  const [paymentSummary, setPaymentSummary] = useState<PaymentSummaryInfo | null>(null);
  const pendingPaymentSummaryRef = useRef<PaymentSummaryInfo | null>(null);
  const [pendingExportAction, setPendingExportAction] = useState<((exportSession?: PendingExportHold | null) => Promise<void>) | null>(null);
  const pendingExportActionRef = useRef<((exportSession?: PendingExportHold | null) => Promise<void>) | null>(null);
  const activeHoldSessionRef = useRef<PendingExportHold | null>(null);
  const activeAuthTokenRef = useRef<string | null>(null);
  const [walletDeducting, setWalletDeducting] = useState<boolean>(false);
  const [simulatedPaymentLoading, setSimulatedPaymentLoading] = useState<boolean>(false);
  const [upiPaymentMethod, setUpiPaymentMethod] = useState<'wallet' | 'upi'>('wallet');
  // Custom top-up amount the user wants to add to wallet
  const [customTopupAmount, setCustomTopupAmount] = useState<string>('');

  // Keepalive refund safety net if user reloads or closes a frozen Chrome tab mid-export
  useEffect(() => {
    const handlePageExit = () => {
      if (activeHoldSessionRef.current) {
        triggerKeepaliveRefundOnExit(activeHoldSessionRef.current, activeAuthTokenRef.current);
      }
    };
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
    };
  }, []);

  const executePaymentWithWallet = async () => {
    // Verify live Supabase Auth session (never trust spoofed localStorage alone)
    let authUser: { id: string; email?: string } | null = null;
    let accessToken: string | null = null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        authUser = session.user;
        accessToken = session.access_token || null;
      }
    } catch (authErr) {
      console.warn("Supabase session verification failed:", authErr);
    }

    const isOwnerExempt = Boolean(
      authUser?.email && authUser.email.toLowerCase().trim() === 'fivenest.india@gmail.com'
    );
    if (isOwnerExempt || paymentCost <= 0) {
      setShowPaymentModal(false);
      pendingPaymentSummaryRef.current = null;
      setPaymentSummary(null);
      const action = pendingExportActionRef.current || pendingExportAction;
      if (action) {
        pendingExportActionRef.current = null;
        setPendingExportAction(null);
        await action(null);
      }
      return;
    }

    if (!currentUser || !authUser?.id) {
      alert("Authentication Required:\n\nPlease Sign In or Register to export production-ready prints.");
      onOpenLogin();
      return;
    }

    if (currentUser.balance < paymentCost) {
      alert(`Insufficient wallet balance (₹${currentUser.balance.toFixed(2)}). Total due is ₹${paymentCost.toFixed(2)}.\n\nPlease recharge your wallet or scan the UPI QR code.`);
      return;
    }

    setWalletDeducting(true);

    try {
      const activeSummary = pendingPaymentSummaryRef.current || paymentSummary;
      const exportDescription = activeSummary?.descLabel || (() => {
        const billing = getBillingMetrics();
        const descLabel = billing.isQuickSizeBilling
          ? `${billing.quickSizeCount} quick sizes (${billing.totalJerseys} jerseys)`
          : `${billing.totalJerseys} jerseys`;
        return `Exported ${descLabel} (${billing.a4Count} A4)`;
      })();

      // 1. Fail-closed server-side credit deduction via Supabase RPC (regular upfront debit)
      const { data: success, error } = await supabase.rpc('deduct_export_credits', {
        amount_to_deduct: paymentCost,
        export_desc: exportDescription
      });

      if (error || !success) {
        throw new Error(error?.message || 'Credit deduction failed or insufficient balance in server wallet.');
      }

      // 2. Register verified hold before rendering starts (protects against crashes/freezes/failures)
      activeAuthTokenRef.current = accessToken;
      const holdSession = await startVerifiedExportSession({
        userId: authUser.id,
        amount: paymentCost,
        description: exportDescription,
        mode: activeSummary?.mode || 'studio',
        totalJobs: activeSummary?.batchJobCount || 1
      });
      activeHoldSessionRef.current = holdSession;

      const details = await fetchUserWallet(authUser.id);
      const finalBalance = (details && typeof details.balance === 'number' && !isNaN(details.balance))
        ? details.balance
        : Math.max(0, Number((currentUser.balance - paymentCost).toFixed(2)));

      // 3. Update user state & localStorage cache
      const updatedUser = {
        ...currentUser,
        id: authUser.id,
        email: authUser.email || currentUser.email,
        balance: finalBalance
      };

      try {
        localStorage.setItem('fivenest_active_user', JSON.stringify(updatedUser));
      } catch (storageErr) {
        console.warn("Failed to save user to localStorage:", storageErr);
      }

      onUserChange(updatedUser);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('fivenest_user_updated', { detail: updatedUser }));
      }

      // 4. Close the modal
      setShowPaymentModal(false);
      pendingPaymentSummaryRef.current = null;
      setPaymentSummary(null);

      // 5. Trigger the verified export action immediately (auto-refunds if < 100%)
      const action = pendingExportActionRef.current || pendingExportAction;
      if (action) {
        pendingExportActionRef.current = null;
        setPendingExportAction(null);
        try {
          await action(holdSession);
        } finally {
          activeHoldSessionRef.current = null;
        }
      } else {
        activeHoldSessionRef.current = null;
      }
    } catch (err: any) {
      activeHoldSessionRef.current = null;
      console.error("Wallet payment execution failed:", err);
      alert(`Payment failed: ${err?.message || err}`);
    } finally {
      setWalletDeducting(false);
    }
  };

  const [upiLoading, setUpiLoading] = useState<boolean>(false);

  const handleDirectUpiPayment = async () => {
    if (upiLoading) return;

    let authUser: { id: string; email?: string } | null = null;
    let accessToken: string | null = null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        authUser = session.user;
        accessToken = session.access_token || null;
      }
    } catch {}

    const isOwnerExempt = Boolean(
      authUser?.email && authUser.email.toLowerCase().trim() === 'fivenest.india@gmail.com'
    );
    if (isOwnerExempt || paymentCost <= 0) {
      setShowPaymentModal(false);
      pendingPaymentSummaryRef.current = null;
      setPaymentSummary(null);
      const action = pendingExportActionRef.current || pendingExportAction;
      if (action) {
        pendingExportActionRef.current = null;
        setPendingExportAction(null);
        await action(null);
      }
      return;
    }

    if (!currentUser || !authUser?.id) {
      alert("Authentication Required:\n\nPlease sign in before completing payment.");
      setShowPaymentModal(false);
      onOpenLogin();
      return;
    }

    setUpiLoading(true);
    const activeSummary = pendingPaymentSummaryRef.current || paymentSummary;
    const upiDescription = activeSummary?.descLabel || (() => {
      const billing = getBillingMetrics();
      const upiDescLabel = billing.isQuickSizeBilling
        ? `${billing.quickSizeCount} quick sizes (${billing.totalJerseys} jerseys)`
        : `${billing.totalJerseys} jerseys`;
      return `Exported ${upiDescLabel}`;
    })();

    try {
      await initiateRazorpayRecharge({
        amount: paymentCost,
        currentUser,
        onSuccess: async (newBalance) => {
          let serverBalance = newBalance;
          const { data: deductSuccess, error: deductErr } = await supabase.rpc('deduct_export_credits', {
            amount_to_deduct: paymentCost,
            export_desc: `${upiDescription} (Live UPI: ₹${paymentCost})`
          });

          if (deductErr || !deductSuccess) {
            alert(`Payment received into wallet, but export deduction failed: ${deductErr?.message || 'Please retry export from your wallet balance.'}`);
            setUpiLoading(false);
            return;
          }

          activeAuthTokenRef.current = accessToken;
          const holdSession = await startVerifiedExportSession({
            userId: authUser!.id,
            amount: paymentCost,
            description: upiDescription,
            mode: activeSummary?.mode || 'studio',
            totalJobs: activeSummary?.batchJobCount || 1
          });
          activeHoldSessionRef.current = holdSession;

          const details = await fetchUserWallet(authUser!.id);
          if (details && typeof details.balance === 'number' && !isNaN(details.balance)) {
            serverBalance = details.balance;
          } else {
            serverBalance = Math.max(0, newBalance - paymentCost);
          }

          const updatedUser = {
            ...currentUser,
            id: authUser!.id,
            email: authUser!.email || currentUser.email,
            balance: serverBalance
          };
          localStorage.setItem('fivenest_active_user', JSON.stringify(updatedUser));
          onUserChange(updatedUser);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('fivenest_user_updated', { detail: updatedUser }));
          }

          setUpiLoading(false);
          setShowPaymentModal(false);
          pendingPaymentSummaryRef.current = null;
          setPaymentSummary(null);

          // Trigger verified export immediately!
          const action = pendingExportActionRef.current || pendingExportAction;
          if (action) {
            pendingExportActionRef.current = null;
            setPendingExportAction(null);
            try {
              await action(holdSession);
            } finally {
              activeHoldSessionRef.current = null;
            }
          } else {
            activeHoldSessionRef.current = null;
          }
        },
        onError: (errMsg) => {
          setUpiLoading(false);
          alert(`Payment could not be completed: ${errMsg}`);
        },
        onDismiss: () => {
          setUpiLoading(false);
        }
      });
    } catch (err: any) {
      setUpiLoading(false);
      alert(`Payment error: ${err.message || err}`);
    }
  };

  const executePaymentWithUPI = handleDirectUpiPayment;

  // Add funds to wallet via Razorpay
  const [topupLoading, setTopupLoading] = useState(false);
  const [topupMessage, setTopupMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const handleCustomTopup = async () => {
    const amt = parseFloat(customTopupAmount);
    if (!amt || amt <= 0 || isNaN(amt)) {
      setTopupMessage({ text: 'Enter a valid amount (e.g. ₹100)', ok: false });
      return;
    }
    if (amt > 50000) {
      setTopupMessage({ text: 'Maximum wallet recharge limit is ₹50,000/-', ok: false });
      return;
    }
    if (!currentUser) {
      setTopupMessage({ text: 'Please sign in first.', ok: false });
      return;
    }

    setTopupLoading(true);
    setTopupMessage({ text: 'Connecting to Razorpay...', ok: true });

    try {
      await initiateRazorpayRecharge({
        amount: amt,
        currentUser,
        onSuccess: (newBalance) => {
          setTopupLoading(false);
          const updatedUser = { ...currentUser, balance: newBalance };
          onUserChange(updatedUser);
          setCustomTopupAmount('');
          setTopupMessage({ text: `✅ Added ₹${amt}! New balance: ₹${newBalance.toFixed(2)}`, ok: true });
          setTimeout(() => setTopupMessage(null), 4000);
        },
        onError: (errMsg) => {
          setTopupLoading(false);
          setTopupMessage({ text: errMsg, ok: false });
        },
        onDismiss: () => {
          setTopupLoading(false);
          setTopupMessage(null);
        }
      });
    } catch (err: any) {
      setTopupLoading(false);
      setTopupMessage({ text: err.message || 'Payment initiation failed', ok: false });
    }
  };
  const [activeSheetIndex, setActiveSheetIndex] = useState<number>(0);
  const [exportProgress, setExportProgress] = useState<string>("");
  const [exportProgressPct, setExportProgressPct] = useState<number>(0);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Advance Design Presets & Batch Auto-Export states
  const [advancePresets, setAdvancePresets] = useState<DesignPresetItem[]>([]);
  const [loadingPresets, setLoadingPresets] = useState<boolean>(false);
  const [selectedPresetIds, setSelectedPresetIds] = useState<string[]>([]);
  const [isPresetsMinimized, setIsPresetsMinimized] = useState<boolean>(true); // Minimized by default as requested
  const [showSavePresetModal, setShowSavePresetModal] = useState<boolean>(false);
  const [newPresetNameInput, setNewPresetNameInput] = useState<string>('');
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [editingPresetName, setEditingPresetName] = useState<string>('');
  
  // Continuous Multi-Job Batch Export states
  const [isBatchExporting, setIsBatchExporting] = useState<boolean>(false);
  const [showBatchModal, setShowBatchModal] = useState<boolean>(false);
  const [batchCurrentJobIndex, setBatchCurrentJobIndex] = useState<number>(0);
  const [batchTotalJobs, setBatchTotalJobs] = useState<number>(0);
  const [batchCurrentJobName, setBatchCurrentJobName] = useState<string>('');
  const [batchPanelStatus, setBatchPanelStatus] = useState<string>('');
  const [batchPanelPct, setBatchPanelPct] = useState<number>(0);
  const abortBatchRef = useRef<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  // Load custom fonts & nesting preferences on mount
  useEffect(() => {
    // Custom fonts
    const savedFonts = localStorage.getItem('teedex_custom_fonts');
    if (savedFonts) {
      try {
        const parsed = JSON.parse(savedFonts) as {name: string, url: string}[];
        parsed.forEach(async (font) => {
          try {
            let alreadyLoaded = false;
            document.fonts.forEach(f => {
              if (f.family === font.name) alreadyLoaded = true;
            });
            if (!alreadyLoaded) {
              try {
                const fontFace = new FontFace(font.name, `url(${font.url})`);
                const loaded = await fontFace.load();
                document.fonts.add(loaded);
              } catch (loadErr) {
                try {
                  const rawBuffer = dataUrlToArrayBuffer(font.url);
                  await loadFontBinaryIntoBrowser(font.name, rawBuffer);
                } catch (repairErr) {
                  console.warn("Could not repair stored font in nestingView:", font.name, repairErr);
                }
              }
            }
          } catch (e) {
            console.error("Error loading custom font from storage", e);
          }
        });
      } catch (e) {
        console.error("Failed to parse saved fonts", e);
      }
    }

    // Options persistence
    const savedRollW = localStorage.getItem('fivenest_pref_roll_w');
    if (savedRollW) {
      try { setRollW(JSON.parse(savedRollW)); } catch (e) {}
    }
    const savedRollH = localStorage.getItem('fivenest_pref_roll_h');
    if (savedRollH) {
      try { setRollH(JSON.parse(savedRollH)); } catch (e) {}
    }
    const savedGap = localStorage.getItem('fivenest_pref_item_gap');
    if (savedGap) {
      try { setItemGap(JSON.parse(savedGap)); } catch (e) {}
    }
    const savedTight = localStorage.getItem('fivenest_pref_tightest_fit');
    if (savedTight) {
      try { setTightestFit(JSON.parse(savedTight)); } catch (e) {}
    }
    const savedRotate = localStorage.getItem('fivenest_pref_rotate_to_fit');
    if (savedRotate) {
      try { setRotateToFit(JSON.parse(savedRotate)); } catch (e) {}
    }
    const savedDpi = localStorage.getItem('fivenest_pref_dpi');
    if (savedDpi) {
      try { setDpi(JSON.parse(savedDpi)); } catch (e) {}
    }

    const handleCollarSizesChanged = () => {
      setCollarSizes(getCollarExportSizes());
    };
    window.addEventListener('collar-export-sizes-changed', handleCollarSizesChanged);
    return () => {
      window.removeEventListener('collar-export-sizes-changed', handleCollarSizesChanged);
    };
  }, []);

  // Load and sync Advance Design Presets
  const loadAdvancePresets = async () => {
    setLoadingPresets(true);
    try {
      const all = await getLocalPresets(currentUser?.email);
      const valid = all.filter(p => isPresetValid(p));
      valid.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
      setAdvancePresets(valid);
      setSelectedPresetIds(prev => prev.filter(id => valid.some(p => p.id === id)));
    } catch (e) {
      console.error('Error loading advance presets:', e);
    } finally {
      setLoadingPresets(false);
    }
  };

  useEffect(() => {
    loadAdvancePresets();
    const handlePresetsChanged = () => loadAdvancePresets();
    window.addEventListener('fivenest_presets_updated', handlePresetsChanged);
    return () => {
      window.removeEventListener('fivenest_presets_updated', handlePresetsChanged);
    };
  }, [currentUser?.email]);

  const handleSaveAdvancePreset = async () => {
    const defaultName = `${metadata.customerName || 'Job'} - Order #${metadata.orderNum || '01'}`.trim();
    const finalName = (newPresetNameInput.trim() || defaultName).trim();
    
    const currentItems = getItemsToExport();
    if (currentItems.length === 0 && records.length === 0 && (!metadata.manualGrid || Object.keys(metadata.manualGrid).length === 0)) {
      alert("Cannot save preset: No artwork or order data found in current job. Please add artwork or roster data first.");
      return;
    }

    try {
      let userId = (currentUser as any)?.id;
      try {
        const { data: authData } = await supabase.auth.getUser();
        if (authData?.user?.id) userId = authData.user.id;
      } catch {}

      const res = await saveAdvancePreset({
        name: finalName,
        config: designConfig,
        records,
        metadata,
        userEmail: currentUser?.email,
        userId
      });

      if (res.success && res.preset) {
        setShowSavePresetModal(false);
        setNewPresetNameInput('');
        await loadAdvancePresets();
        setSelectedPresetIds(prev => [...prev.filter(id => id !== res.preset!.id), res.preset!.id]);
        alert(`✅ Advance Design Preset "${finalName}" saved successfully!\n\nIncludes complete job data: Artwork configuration, CSV roster, and Order details (Stored up to 10 presets, valid for 3 days).`);
      } else {
        alert(`Failed to save preset: ${res.error || 'Unknown error'}`);
      }
    } catch (err: any) {
      alert(`Error saving preset: ${err?.message || err}`);
    }
  };

  const handleRenamePreset = async (presetId: string) => {
    const newName = editingPresetName.trim();
    if (!newName) {
      setEditingPresetId(null);
      return;
    }
    let userId = (currentUser as any)?.id;
    try {
      const { data: authData } = await supabase.auth.getUser();
      if (authData?.user?.id) userId = authData.user.id;
    } catch {}

    const ok = await updatePresetName(presetId, newName, currentUser?.email, userId);
    if (ok) {
      setAdvancePresets(prev => prev.map(p => p.id === presetId ? { ...p, name: newName, updatedAt: new Date().toISOString() } : p));
    }
    setEditingPresetId(null);
  };

  const handleDeletePreset = async (presetId: string, name: string) => {
    if (!confirm(`Are you sure you want to delete preset "${name}"?`)) return;
    await deletePresetFromIndexedDB(presetId);
    setSelectedPresetIds(prev => prev.filter(id => id !== presetId));
    await loadAdvancePresets();
  };

  const handleLoadPresetIntoStudio = (preset: DesignPresetItem) => {
    if (!confirm(`Load preset "${preset.name}" into current Studio session?\n\nThis will load the design configuration, roster records (${preset.records?.length || 0} rows), and order details.`)) {
      return;
    }

    if (preset.config && onDesignConfigChange) {
      onDesignConfigChange(JSON.parse(JSON.stringify(preset.config)));
    }
    if (preset.records && onRecordsChange) {
      onRecordsChange(JSON.parse(JSON.stringify(preset.records)));
    }
    if (preset.metadata && onMetadataChange) {
      onMetadataChange(JSON.parse(JSON.stringify(preset.metadata)));
    }

    alert(`✅ Preset "${preset.name}" loaded into Studio workspace!`);
  };

  const handleToggleSelectPreset = (id: string) => {
    setSelectedPresetIds(prev => 
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleSelectAllPresets = () => {
    if (selectedPresetIds.length === advancePresets.length) {
      setSelectedPresetIds([]);
    } else {
      setSelectedPresetIds(advancePresets.map(p => p.id));
    }
  };

  // Helper to compile the list of all panel pieces to export on the fly with Selective Panel Filtering
  const getItemsToExport = (
    overrideConfig?: ArtDesignConfig,
    overrideRecords?: PlayerRecord[],
    overrideMeta?: OrderMetadata
  ): PlacedItem[] => {
    const activeCfg = overrideConfig || designConfig;
    const activeRecords = overrideRecords || records;
    const activeMetadata = overrideMeta || metadata;

    const { 
      frontHasArtwork: fHas, 
      backHasArtwork: bHas, 
      sleeveHasArtwork: sHas, 
      a4HasArtwork: a4Has, 
      collarHasArtwork: cHas,
      anyArtworkUploaded: hasArt 
    } = checkArtworkUploadStatus(activeCfg, activeMetadata);

    // STRICT VALIDATION: If NO artwork image is uploaded in ANY panel, export 0 panels
    if (!hasArt) {
      return [];
    }

    const items: PlacedItem[] = [];

    activeRecords.forEach((player, idx) => {
      const sizeConf = sizeDB[player.size] || sizeDB["40"] || Object.values(sizeDB)[0];
      if (!sizeConf) return;
      const isSleeveOnly = player.name.toUpperCase() === 'SLEEVE';
      const isFrontOnly = player.name.toUpperCase() === 'FRONT';
      const isBackOnly = player.name.toUpperCase() === 'BACK';
      
      for (let q = 0; q < player.qty; q++) {
        const itemIndex = `${player.id}-item-${idx}-${q}`;
        
        // Front panel: Include only if front artwork exists (or front only roster)
        const includeFront = (fHas || isFrontOnly) && !isSleeveOnly && !isBackOnly;
        if (includeFront) {
          items.push({
            recordId: itemIndex,
            playerName: player.name,
            playerNum: player.number,
            nameFont: player.nameFont,
            numberFont: player.numberFont,
            withoutLogoFront: player.withoutLogoFront,
            panelType: 'front',
            size: player.size,
            w: sizeConf.front?.w || 15,
            h: sizeConf.front?.h || 21,
            x: 0,
            y: 0,
            rotated: false
          });
        }
        
        // Back panel: Include only if back artwork exists (or back only roster)
        const includeBack = (bHas || isBackOnly) && !isSleeveOnly && !isFrontOnly;
        if (includeBack) {
          items.push({
            recordId: itemIndex,
            playerName: player.name,
            playerNum: player.number,
            nameFont: player.nameFont,
            numberFont: player.numberFont,
            panelType: 'back',
            size: player.size,
            w: sizeConf.back?.w || 15,
            h: sizeConf.back?.h || 21,
            x: 0,
            y: 0,
            rotated: false
          });
        }

        // Sleeve panels: Include ONLY if sleeve artwork was actually uploaded!
        const effectiveSleeveType: 'half' | 'full' = player.sleeve === 'full' ? 'full' : 'half';
        const includeSleeve = sHas && player.sleeve !== 'none' && !isFrontOnly && !isBackOnly;

        if (includeSleeve) {
          let sleeveW = 0;
          let sleeveH = 0;
          if (effectiveSleeveType === 'full') {
            sleeveW = activeMetadata.raglanStyle ? (sizeConf.rFull?.w || sizeConf.full?.w || 14) : (sizeConf.full?.w || 14);
            sleeveH = activeMetadata.raglanStyle ? (sizeConf.rFull?.h || sizeConf.full?.h || 18) : (sizeConf.full?.h || 18);
          } else {
            sleeveW = activeMetadata.raglanStyle ? (sizeConf.rHalf?.w || sizeConf.half?.w || 14) : (sizeConf.half?.w || 7);
            sleeveH = activeMetadata.raglanStyle ? (sizeConf.rHalf?.h || sizeConf.half?.h || 7) : (sizeConf.half?.h || 7);
          }

          if (activeMetadata.halfSleeveMerge && effectiveSleeveType === 'half' && !activeMetadata.raglanStyle) {
            items.push({
              recordId: itemIndex,
              playerName: player.name,
              playerNum: player.number,
              panelType: 'sleeve-merged',
              size: player.size,
              w: sleeveW,
              h: (sleeveH * 2) + 0.2,
              x: 0,
              y: 0,
              rotated: false,
              sleeveType: effectiveSleeveType,
              isRaglan: activeMetadata.raglanStyle
            });
          } else {
            items.push({
              recordId: itemIndex,
              playerName: player.name,
              playerNum: player.number,
              panelType: 'sleeve-left',
              size: player.size,
              w: sleeveW,
              h: sleeveH,
              x: 0,
              y: 0,
              rotated: false,
              sleeveType: effectiveSleeveType,
              isRaglan: activeMetadata.raglanStyle
            });
            items.push({
              recordId: itemIndex,
              playerName: player.name,
              playerNum: player.number,
              panelType: 'sleeve-right',
              size: player.size,
              w: sleeveW,
              h: sleeveH,
              x: 0,
              y: 0,
              rotated: false,
              sleeveType: effectiveSleeveType,
              isRaglan: activeMetadata.raglanStyle
            });
          }
        }

        // Standalone A4 chest/print panel (10x11 in)
        const includeA4 = activeMetadata.a4BackPrint && a4Has && !isSleeveOnly;
        if (includeA4) {
          items.push({
            recordId: itemIndex,
            playerName: player.name,
            playerNum: player.number,
            nameFont: player.nameFont,
            numberFont: player.numberFont,
            panelType: 'a4-print',
            size: player.size,
            w: 10,
            h: 11,
            x: 0,
            y: 0,
            rotated: false
          });
        }

        // Collar panel: 2 sets (Small Collars 18-30 & Big Collar 32-60)
        // Custom dimensions loaded from Size Editor
        // Total nested collars across the 2 sets = total number of t-shirts
        const includeCollar = cHas && exportCollar && !isSleeveOnly && !isFrontOnly && !isBackOnly;
        if (includeCollar) {
          const isYouth = isYouthCollarSize(player.size);
          const collarW = isYouth ? collarSizes.small.w : collarSizes.big.w;
          const collarH = isYouth ? collarSizes.small.h : collarSizes.big.h;
          items.push({
            recordId: `${itemIndex}-collar`,
            playerName: player.name,
            playerNum: player.number,
            panelType: 'collar',
            size: player.size,
            w: collarW,
            h: collarH,
            x: 0,
            y: 0,
            rotated: false
          });
        }
      }
    });

    return items;
  };

  // Trigger Nesting layout calculations
  const runNesting = (forceNesting?: boolean): NestingSheet[] => {
    const isNestingAllowed = forceNesting ?? enableNesting;
    if (!anyArtworkUploaded) {
      alert("Artwork file is not detected!\n\nNo uploaded artwork found in Step 1: Artwork. Please upload an artwork file for at least one panel (Front, Back, or Sleeves) before generating nested rolls.");
      return [];
    }

    if (records.length === 0) {
      alert("No items in order to nest. Please import a CSV or add quick size quantities first.");
      return [];
    }

    setIsNesting(true);
    
    const itemsToPack = getItemsToExport();
    if (itemsToPack.length === 0) {
      alert("Artwork file is not detected!\n\nNo printable panels found to nest. Please upload an artwork file in Step 1: Artwork.");
      setIsNesting(false);
      return [];
    }

    if (!isNestingAllowed) {
      setIsNesting(false);
      return [];
    }

    // Sort items by height descending for optimal packing
    itemsToPack.sort((a, b) => b.h - a.h);

    // 2. Perform Bin Packing
    let sheets: NestingSheet[] = [];
    const effectiveRollH = rollH;
    
    if (tightestFit) {
      sheets = packItemsTight(itemsToPack, effectiveRollH);
    } else {
      sheets = packItemsShelf(itemsToPack, effectiveRollH);
    }

    nestingSheetsRef.current = sheets;
    setNestingSheets(sheets);
    setActiveSheetIndex(0);
    setIsNesting(false);

    // Play victory confetti for premium experience
    confetti({
      particleCount: 80,
      spread: 60,
      origin: { y: 0.8 },
      colors: ['#9b4dff', '#ff8c00', '#00e676']
    });

    return sheets;
  };

  // --- 2D packing algorithms ---

  // Shelf Packer (Classic Row-based)
  const packItemsShelf = (items: any[], maxHParam?: number) => {
    const effectiveRollH = maxHParam ?? rollH;
    const sheets: NestingSheet[] = [];
    let currentItems: PlacedItem[] = [];
    let currentX = 0;
    let currentY = 0;
    let shelfHeight = 0;

    const commitSheet = () => {
      if (currentItems.length === 0) return;
      let maxH = 0;
      currentItems.forEach(item => {
        maxH = Math.max(maxH, item.y + item.h);
      });
      sheets.push({
        width: rollW,
        height: maxH,
        items: [...currentItems],
        efficiency: calculateEfficiency(currentItems, rollW, maxH)
      });
      currentItems = [];
      currentX = 0;
      currentY = 0;
      shelfHeight = 0;
    };

    for (const item of items as any[]) {
      const itemW = item.w;
      const itemH = item.h;
      const canRotate = rotateToFit && (itemH <= rollW);

      let placed = false;

      // 1. Try fit on current shelf
      if (currentX + itemW <= rollW && currentY + itemH <= effectiveRollH) {
        currentItems.push({
          ...item,
          x: currentX,
          y: currentY,
          rotated: false
        });
        currentX += itemW + itemGap;
        shelfHeight = Math.max(shelfHeight, itemH);
        placed = true;
      }
      // 2. Try fit rotated on current shelf
      else if (canRotate && currentX + itemH <= rollW && currentY + itemW <= effectiveRollH) {
        currentItems.push({
          ...item,
          w: itemH,
          h: itemW,
          x: currentX,
          y: currentY,
          rotated: true
        });
        currentX += itemH + itemGap;
        shelfHeight = Math.max(shelfHeight, itemW);
        placed = true;
      }

      // 3. Start new shelf on same sheet
      if (!placed) {
        const nextY = currentY + shelfHeight + itemGap;
        
        if (nextY + itemH <= effectiveRollH) {
          currentY = nextY;
          currentX = 0;
          shelfHeight = itemH;
          
          currentItems.push({
            ...item,
            x: currentX,
            y: currentY,
            rotated: false
          });
          currentX += itemW + itemGap;
          placed = true;
        } else if (canRotate && nextY + itemW <= effectiveRollH) {
          currentY = nextY;
          currentX = 0;
          shelfHeight = itemW;

          currentItems.push({
            ...item,
            w: itemH,
            h: itemW,
            x: currentX,
            y: currentY,
            rotated: true
          });
          currentX += itemH + itemGap;
          placed = true;
        }
      }

      // 4. Start new sheet
      if (!placed) {
        commitSheet();
        currentItems.push({
          ...item,
          x: 0,
          y: 0,
          rotated: false
        });
        currentX = itemW + itemGap;
        shelfHeight = itemH;
      }
    }

    commitSheet();
    return sheets;
  };

  // Node-Splitting Packer (Tight 2D bin packing)
  const packItemsTight = (items: any[], maxHParam?: number) => {
    const effectiveRollH = maxHParam ?? rollH;
    const sheets: NestingSheet[] = [];

    const splitNode = (node: PackNode, w: number, h: number) => {
      node.used = true;
      node.down = new PackNode(node.x, node.y + h, node.w, node.h - h);
      node.right = new PackNode(node.x + w, node.y, node.w - w, h);
    };

    const findNode = (root: PackNode, w: number, h: number): PackNode | null => {
      if (root.used) {
        return findNode(root.right!, w, h) || findNode(root.down!, w, h);
      }
      if (w <= root.w && h <= root.h) {
        return root;
      }
      return null;
    };

    for (const item of items) {
      const padW = item.w + itemGap;
      const padH = item.h + itemGap;
      let placed = false;

      // Try placing on existing sheets
      for (const sheet of sheets) {
        let node = findNode((sheet as any).root, padW, padH);
        let rotated = false;

        if (!node && rotateToFit) {
          node = findNode((sheet as any).root, padH, padW);
          if (node) rotated = true;
        }

        if (node) {
          const packW = rotated ? padH : padW;
          const packH = rotated ? padW : padH;
          splitNode(node, packW, packH);
          sheet.items.push({
            ...item,
            w: rotated ? item.h : item.w,
            h: rotated ? item.w : item.h,
            x: node.x,
            y: node.y,
            rotated
          });
          placed = true;
          break;
        }
      }

      // Start a new sheet
      if (!placed) {
        const rootNode = new PackNode(0, 0, rollW, effectiveRollH);
        let rotated = false;
        
        let node = findNode(rootNode, padW, padH);
        if (!node && rotateToFit) {
          node = findNode(rootNode, padH, padW);
          if (node) rotated = true;
        }

        const packW = rotated ? padH : padW;
        const packH = rotated ? padW : padH;
        
        const newItems: PlacedItem[] = [];
        
        if (node) {
          splitNode(node, packW, packH);
          newItems.push({
            ...item,
            w: rotated ? item.h : item.w,
            h: rotated ? item.w : item.h,
            x: node.x,
            y: node.y,
            rotated
          });
        } else {
          // Force fallback place at origin if it doesn't fit the sheet boundaries
          newItems.push({
            ...item,
            x: 0,
            y: 0,
            rotated: false
          });
        }

        sheets.push({
          width: rollW,
          height: effectiveRollH, // we will trim actual height later
          items: newItems,
          efficiency: 0,
          // Attach root for next items
          root: rootNode
        } as any);
      }
    }

    // Post-process sheets: trim actual height & compute efficiency
    sheets.forEach(sheet => {
      let maxBottom = 0;
      sheet.items.forEach(item => {
        maxBottom = Math.max(maxBottom, item.y + item.h);
      });
      sheet.height = maxBottom > 0 ? maxBottom : effectiveRollH;
      sheet.efficiency = calculateEfficiency(sheet.items, rollW, sheet.height);
    });

    return sheets;
  };

  const calculateEfficiency = (items: PlacedItem[], totalW: number, totalH: number) => {
    let itemArea = 0;
    items.forEach(item => {
      itemArea += item.w * item.h;
    });
    const totalArea = totalW * totalH;
    return totalArea > 0 ? Math.round((itemArea / totalArea) * 100) : 0;
  };

  // Draw Nested Canvas Preview
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || nestingSheets.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sheet = nestingSheets[activeSheetIndex];
    if (!sheet) return;

    // Scale canvas pixels
    // Let's map rollW to a standard visual width of 480px.
    const scale = 480 / rollW;
    canvas.width = 480;
    canvas.height = sheet.height * scale;

    // Background roll color
    const isLightMode = document.querySelector('.app-layout')?.classList.contains('light');
    ctx.fillStyle = isLightMode ? '#e2e8f0' : '#1e1e24';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw gridlines
    ctx.strokeStyle = isLightMode ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < canvas.width; x += 30) {
      ctx.strokeRect(x, 0, 0.1, canvas.height);
    }

    // Colors mapping for panels to make nesting clear
    const colors = {
      'front': 'rgba(155, 77, 255, 0.25)', // Purple
      'back': 'rgba(255, 140, 0, 0.25)',  // Orange
      'sleeve-left': 'rgba(0, 230, 118, 0.25)', // Green
      'sleeve-right': 'rgba(0, 230, 118, 0.25)',
      'sleeve-merged': 'rgba(0, 150, 136, 0.25)', // Teal
      'a4-print': 'rgba(255, 23, 68, 0.25)', // Red
      'collar': 'rgba(14, 165, 233, 0.25)' // Sky blue
    };

    const strokeColors = {
      'front': '#9b4dff',
      'back': '#ff8c00',
      'sleeve-left': '#00e676',
      'sleeve-right': '#00e676',
      'sleeve-merged': '#009688',
      'a4-print': '#ff1744',
      'collar': '#0ea5e9'
    };

    // Draw nested blocks
    sheet.items.forEach(item => {
      const rx = item.x * scale;
      const ry = item.y * scale;
      const rw = item.w * scale;
      const rh = item.h * scale;

      ctx.fillStyle = colors[item.panelType] || 'rgba(255,255,255,0.1)';
      ctx.strokeStyle = strokeColors[item.panelType] || '#fff';
      ctx.lineWidth = 1.5;
      
      // Draw item rectangle
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);

      // Add label text inside rect if it fits
      if (rw > 30 && rh > 25) {
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 8px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        
        const textY = ry + rh / 2;
        ctx.fillText(`${item.panelType.toUpperCase()} ${item.size}`, rx + rw/2, textY - 4);
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.font = '7px system-ui';
        ctx.fillText(item.playerName || '-', rx + rw/2, textY + 5);
      }
    });
  }, [nestingSheets, activeSheetIndex, rollW]);

  // High-Resolution Sublimation Rendering in Browser Canvas
  const renderPanelGraphic = (
    item: PlacedItem, 
    scaleDpi: number, 
    isPreview?: boolean,
    overrideConfig?: ArtDesignConfig,
    overrideRecords?: PlayerRecord[],
    overrideMeta?: OrderMetadata
  ): Promise<HTMLCanvasElement> => {
    const activeConfig = overrideConfig || designConfig;
    const activeRecords = overrideRecords || records;
    const activeMeta = overrideMeta || metadata;

    if (item.panelType === 'sleeve-merged') {
      const singleH = (item.h - 0.2) / 2;
      const leftItem: PlacedItem = { ...item, panelType: 'sleeve-left', h: singleH, isMergedSleeve: true };
      const rightItem: PlacedItem = { ...item, panelType: 'sleeve-right', h: singleH, isMergedSleeve: true };
      
      return Promise.all([
        renderPanelGraphic(leftItem, scaleDpi, isPreview, overrideConfig, overrideRecords, overrideMeta),
        renderPanelGraphic(rightItem, scaleDpi, isPreview, overrideConfig, overrideRecords, overrideMeta)
      ]).then(([leftCanvas, rightCanvas]) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d')!;
        canvas.width = Math.round(item.w * scaleDpi);
        canvas.height = Math.round(item.h * scaleDpi);
        
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        ctx.drawImage(leftCanvas, 0, 0);
        ctx.drawImage(rightCanvas, 0, Math.round((singleH + 0.2) * scaleDpi));
        
        return canvas;
      });
    }

    // Specialized Collar Panel Rendering (18"x4.5" or 16"x4.5" Youth, Flat or Curved Arch)
    if (item.panelType === 'collar') {
      return new Promise((resolve) => {
        const widthPx = Math.round(item.w * scaleDpi);
        const heightPx = Math.round(item.h * scaleDpi);
        const canvas = document.createElement('canvas');
        canvas.width = widthPx;
        canvas.height = heightPx;
        const ctx = canvas.getContext('2d')!;

        const collarConf = activeConfig?.collar || {
          physicalWidth: 18,
          physicalHeight: 4.5,
          backgroundType: 'generate',
          generatedColor1: '#0A192F',
          generatedColor2: '#162A45',
          generatedStyle: 'solid',
          curved: false,
          curveAmount: 0.8,
          stripes: [
            { id: 'cs-1', color: '#FFFFFF', height: 0.15, yOffset: 0.50 },
            { id: 'cs-2', color: '#EA580C', height: 0.18, yOffset: 0.72 }
          ]
        };

        const collarPhysicalH = item.h || 4.5;

        const renderCollarContent = (bgImg?: HTMLImageElement) => {
          // 1. Determine background color, sampling image edge color if image is uploaded
          let collarBgColor = collarConf.generatedColor1 || '#0A192F';
          if (bgImg) {
            const sampled = sampleImageEdgeColor(bgImg);
            if (sampled) collarBgColor = sampled;
          }

          // 1a. Clip artwork area so strokes and fills touch borders flush without bleeding outside
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, widthPx, heightPx);
          ctx.clip();

          // 1b. Fill the WHOLE box with background colour (guarantees entire box is filled!)
          ctx.fillStyle = collarBgColor;
          ctx.fillRect(-2, 0, widthPx + 4, heightPx);

          // If gradient is used (and not upload mode), apply gradient to whole box
          if (collarConf.backgroundType !== 'upload') {
            const c1 = collarConf.generatedColor1 || '#0A192F';
            const c2 = collarConf.generatedColor2 || '#162A45';
            const style = collarConf.generatedStyle || 'solid';

            if (style === 'solid') {
              ctx.fillStyle = c1;
              ctx.fillRect(-2, 0, widthPx + 4, heightPx);
            } else if (style.includes('gradient')) {
              let grad: CanvasGradient;
              if (style === 'gradient-linear-lr') {
                grad = ctx.createLinearGradient(0, 0, widthPx, 0);
              } else if (style === 'gradient-linear-tb') {
                grad = ctx.createLinearGradient(0, 0, 0, heightPx);
              } else if (style === 'gradient-linear-diag') {
                grad = ctx.createLinearGradient(0, 0, widthPx, heightPx);
              } else {
                grad = ctx.createRadialGradient(widthPx / 2, heightPx / 2, 10, widthPx / 2, heightPx / 2, widthPx * 0.6);
              }

              if (collarConf.gradientStops && collarConf.gradientStops.length >= 2) {
                const sortedStops = [...collarConf.gradientStops].sort((a: any, b: any) => a.offset - b.offset);
                sortedStops.forEach((s: any) => {
                  grad.addColorStop(Math.max(0, Math.min(1, s.offset / 100)), s.color);
                });
              } else {
                grad.addColorStop(0, c1);
                grad.addColorStop(1, c2);
              }
              ctx.fillStyle = grad;
              ctx.fillRect(-2, 0, widthPx + 4, heightPx);
            }
          } else if (bgImg) {
            // Uploaded image background
            if (!collarConf.curved) {
              ctx.drawImage(bgImg, 0, 0, widthPx, heightPx);
            } else {
              const archAmountInches = collarConf.curveAmount ?? 0.8;
              const archH = Math.round(archAmountInches * (heightPx / collarPhysicalH));
              ctx.save();
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              const sliceStep = 0.5;
              for (let x = 0; x < widthPx; x += sliceStep) {
                const u = (x - widthPx / 2) / (widthPx / 2);
                const dy = archH * (u * u);
                const srcX = (x / widthPx) * bgImg.naturalWidth;
                const srcW = (sliceStep / widthPx) * bgImg.naturalWidth;
                ctx.drawImage(
                  bgImg,
                  srcX, 0, srcW, bgImg.naturalHeight,
                  x, dy, sliceStep + 0.2, heightPx
                );
              }
              ctx.restore();
            }
          }

          // 2. Horizontal Collar Stripes - Continuous Subpixel Vector Paths (Razor-Sharp, Safe)
          if (collarConf.stripes && collarConf.stripes.length > 0) {
            const archAmountInches = collarConf.curveAmount ?? 0.8;
            const archH = archAmountInches * (heightPx / collarPhysicalH);

            collarConf.stripes.forEach(st => {
              if (!st) return;
              const sHeight = typeof st.height === 'number' ? st.height : 0.15;
              const sYOffset = typeof st.yOffset === 'number' ? st.yOffset : 0.50;
              const stripeY = (sYOffset / collarPhysicalH) * heightPx;
              const stripeH = Math.max(2, (sHeight / collarPhysicalH) * heightPx);

              ctx.save();
              ctx.fillStyle = st.color || '#ffffff';
              ctx.beginPath();

              if (collarConf.curved) {
                const step = 0.5;
                const uLeft = (-2 - widthPx / 2) / (widthPx / 2);
                ctx.moveTo(-2, stripeY + archH * (uLeft * uLeft));

                for (let x = -2; x <= widthPx + 2; x += step) {
                  const u = (x - widthPx / 2) / (widthPx / 2);
                  ctx.lineTo(x, stripeY + archH * (u * u));
                }

                const uRight = (widthPx + 2 - widthPx / 2) / (widthPx / 2);
                ctx.lineTo(widthPx + 2, stripeY + stripeH + archH * (uRight * uRight));

                for (let x = widthPx + 2; x >= -2; x -= step) {
                  const u = (x - widthPx / 2) / (widthPx / 2);
                  ctx.lineTo(x, stripeY + stripeH + archH * (u * u));
                }

                ctx.closePath();
                ctx.fill();
              } else {
                ctx.fillRect(-2, stripeY, widthPx + 4, stripeH);
              }
              ctx.restore();
            });
          }

          ctx.restore(); // Restore clip

          // 3. Test mode watermark if active
          if (testMode) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 23, 68, 0.18)';
            ctx.fillStyle = 'rgba(255, 23, 68, 0.12)';
            ctx.lineWidth = Math.round(3 * (scaleDpi / 100));
            ctx.font = `bold ${Math.round(28 * (scaleDpi / 100))}px system-ui`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.translate(widthPx / 2, heightPx / 2);
            ctx.fillText("TEST COPY - 72 DPI ONLY", 0, 0);
            ctx.restore();
          }

          resolve(canvas);
        };

        const collarUploadUrl = collarConf.uploadedFileUrl || activeConfig?.trim?.collar?.uploadedUrl;
        if (collarConf.backgroundType === 'upload' && collarUploadUrl) {
          getCachedImage(collarUploadUrl).then(img => {
            renderCollarContent(img || undefined);
          }).catch(() => {
            renderCollarContent();
          });
        } else {
          renderCollarContent();
        }
      });
    }

    return new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;

      // Convert dimensions to pixels
      const widthPx = Math.round(item.w * scaleDpi);
      const heightPx = Math.round(item.h * scaleDpi);
      canvas.width = widthPx;
      canvas.height = heightPx;

      let panelTypeKey: 'front' | 'back' | 'sleeveLeft' | 'sleeveRight' | 'a4Print';
      if (item.panelType === 'front') panelTypeKey = 'front';
      else if (item.panelType === 'back') panelTypeKey = 'back';
      else if (item.panelType === 'sleeve-left' || item.panelType === 'sleeve-merged') panelTypeKey = 'sleeveLeft';
      else if (item.panelType === 'sleeve-right') panelTypeKey = 'sleeveRight';
      else if (item.panelType === 'a4-print') panelTypeKey = 'a4Print';
      else {
        panelTypeKey = 'sleeveLeft';
      }
      const conf = activeConfig[panelTypeKey] || activeConfig.front;

      // Reference Size 40 base dimensions (inches) for perfect grading normalization across Size 18-60
      const refW = (item.panelType === 'front' || item.panelType === 'back') ? 22 : item.panelType.startsWith('sleeve') ? 20 : 10;
      const refH = (item.panelType === 'front' || item.panelType === 'back') ? 30 : item.panelType.startsWith('sleeve') ? 26 : 11;
      const relW = item.w / refW;
      const relH = item.h / refH;

      // Load optional guides preferences from localStorage (Default ON = true)
      const savedCenter = localStorage.getItem('fivenest_pref_center_marks');
      const centerMarks = savedCenter !== null ? JSON.parse(savedCenter) : true;
      const savedWater = localStorage.getItem('fivenest_pref_size_watermarks');
      const sizeWatermarks = savedWater !== null ? JSON.parse(savedWater) : true;

      const drawTechnicalMarks = () => {
        if (centerMarks && item.panelType !== 'a4-print') {
          ctx.save();
          ctx.shadowColor = 'transparent';
          
          // Smart normalized notch mark: Normalized to reference Size 40 proportions
          // Identical relative appearance & razor sharp across all sizes 18 to 60
          const wPx = Math.max(2, Math.round(0.08 * scaleDpi * relW));
          const hPx = Math.max(4, Math.round(0.22 * scaleDpi * relH));
          const strokePx = Math.max(1, Math.round(((1.5 / 72) * scaleDpi) * relW));
          const leftEdgeXPx = Math.round(widthPx / 2 - wPx / 2);

          // White outside stroke for technical center marks
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = strokePx;
          ctx.strokeRect(leftEdgeXPx - strokePx / 2, 0, wPx + strokePx, hPx + strokePx / 2);
          ctx.strokeRect(leftEdgeXPx - strokePx / 2, heightPx - hPx - strokePx / 2, wPx + strokePx, hPx + strokePx / 2);

          // Top Center & Bottom Center solid patch in Red
          ctx.fillStyle = '#ff1744';
          ctx.fillRect(leftEdgeXPx, 0, wPx, hPx);
          ctx.fillRect(leftEdgeXPx, heightPx - hPx, wPx, hPx);
          ctx.restore();
        }

        if (sizeWatermarks && item.panelType !== 'a4-print') {
          ctx.save();
          // Smart normalized sleeve watermark (14pt reference scaled with panel width)
          const fontSizePx = Math.max(8, Math.round(((14 / 72) * scaleDpi) * relW));
          const strokePx = Math.max(1, Math.round(fontSizePx * 0.12));
          ctx.font = `bold ${fontSizePx}px system-ui`;
          ctx.shadowColor = 'transparent';

          const offset = Math.max(4, Math.round(0.06 * scaleDpi * relW));

          // Sleeve Style on top-right of Back panel
          if (item.panelType === 'back') {
            ctx.textAlign = 'right';
            ctx.textBaseline = 'top';

            const record = activeRecords.find(r => item.recordId.startsWith(r.id));
            const sleeveStyle = record?.sleeve || 'none';
            if (sleeveStyle !== 'none') {
              const isRaglan = item.isRaglan || false;
              const typeStr = sleeveStyle === 'full'
                ? (isRaglan ? 'RAGLAN FULL' : 'FULL')
                : (isRaglan ? 'RAGLAN HALF' : 'HALF');

              // White outside stroke
              ctx.lineJoin = 'round';
              ctx.lineCap = 'round';
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = strokePx * 2;
              ctx.strokeText(typeStr, widthPx - offset, offset);

              // Red Fill
              ctx.fillStyle = '#ff1744';
              ctx.fillText(typeStr, widthPx - offset, offset);
            }
          }

          // Top-right watermark label for Sleeves (LEFT SLEEVE / RIGHT SLEEVE)
          if (item.panelType === 'sleeve-left' || item.panelType === 'sleeve-right') {
            ctx.textAlign = 'right';
            ctx.textBaseline = 'top';
            const isLeft = item.panelType === 'sleeve-left';
            const isRaglan = item.isRaglan || false;
            const isFull = item.sleeveType === 'full';
            const prefix = isRaglan ? 'RAGLAN ' : '';
            const typeStr = isFull ? 'FULL ' : '';
            const sleeveLabel = `${prefix}${typeStr}${isLeft ? 'LEFT SLEEVE' : 'RIGHT SLEEVE'}`;

            // White outside stroke
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = strokePx * 2.5;
            ctx.strokeText(sleeveLabel, widthPx - offset, offset);

            // High-visibility Fill: Blue for Left, Red for Right
            ctx.fillStyle = isLeft ? '#2563EB' : '#DC2626';
            ctx.fillText(sleeveLabel, widthPx - offset, offset);
          }
          ctx.restore();
        }
      };

      const drawSingleText = (text: string, textConf: TextConfig, textX: number, textY: number, maxLimitPx: number) => {
        ctx.save();
        const fontSizePx = Math.round((textConf.fontSize / 30) * heightPx);
        const weightStr = textConf.fontWeight === 'bold' ? 'bold ' : '';
        const isBarcelona = (textConf.fontFamily || '').toLowerCase().includes('barcelona');
        const fontFallbacks = isBarcelona 
          ? '"Barcelona_2013_HD", "barcelona_2013_by_hd", "Barcelona 2013 HD", sans-serif' 
          : 'sans-serif';
        ctx.font = `${weightStr}${fontSizePx}px "${textConf.fontFamily}", ${fontFallbacks}`;
        
        const align = textConf.align || 'center';
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';

        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        // Calculate all active strokes and cumulative line widths for concentric outlines
        const activeStrokes = getEffectiveStrokes(textConf).filter(s => (s.width ?? 0) > 0);
        let runningWidth = 0;
        const cumulativeStrokes = activeStrokes.map(s => {
          runningWidth += s.width;
          return {
            ...s,
            cumulativePx: (runningWidth / 50) * fontSizePx,
          };
        });

        // Reset ctx.letterSpacing
        if ('letterSpacing' in ctx) {
          (ctx as any).letterSpacing = '0px';
        }

        const displayName = resolveCanvasDisplayText(text, textConf.caseType, textConf.fontFamily);
        if (!displayName) {
          ctx.restore();
          return;
        }

        const preserveShaped = shouldPreserveShapedTextRun(displayName, textConf.fontFamily);
        const chars = splitCanvasGraphemes(displayName);
        const charWidths = chars.map(c => ctx.measureText(c).width);
        const shapedTextW = ctx.measureText(displayName).width;
        const spacingPx = (!preserveShaped && textConf.letterSpacing && textConf.letterSpacing > 0)
          ? Math.round(textConf.letterSpacing * scaleDpi)
          : 0;
        const rawTextW = (spacingPx <= 0 && !textConf.isVertical && textConf.effect !== 'arch')
          ? shapedTextW
          : charWidths.reduce((sum, w) => sum + w, 0);
        const totalSpacing = Math.max(0, chars.length - 1) * spacingPx;
        const totalTextW = rawTextW + totalSpacing;

        // Calculate custom position based on alignment
        let targetX = textX;
        if (textConf.effect !== 'arch' && textConf.xPos === undefined) {
          if (align === 'left') {
            targetX = (widthPx / 2) - (maxLimitPx / 2);
          } else if (align === 'right') {
            targetX = (widthPx / 2) + (maxLimitPx / 2);
          }
        }

        // Apply drop shadow effect
        if (textConf.effect === 'shadow') {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
          ctx.shadowBlur = 8 * (scaleDpi / 100);
          ctx.shadowOffsetX = 3 * (scaleDpi / 100);
          ctx.shadowOffsetY = 3 * (scaleDpi / 100);
        }

        const getTextFillStyle = (measuredTextW: number, textH: number): string | CanvasGradient => {
          if (textConf.fillType === 'gradient') {
            const stops = (textConf.gradientStops && textConf.gradientStops.length >= 2)
              ? textConf.gradientStops
              : [textConf.gradientColor1 || textConf.color || '#00e5ff', textConf.gradientColor2 || '#ff0055'];
            const dir = textConf.gradientDirection || 'vertical';
            let grad: CanvasGradient;
            if (dir === 'horizontal') {
              grad = ctx.createLinearGradient(-measuredTextW / 2, 0, measuredTextW / 2, 0);
            } else if (dir === 'radial') {
              grad = ctx.createRadialGradient(0, 0, 2, 0, 0, textH);
            } else if (dir === 'diagonal') {
              grad = ctx.createLinearGradient(-measuredTextW / 2, -textH / 2, measuredTextW / 2, textH / 2);
            } else {
              grad = ctx.createLinearGradient(0, -textH / 2, 0, textH / 2);
            }
            stops.forEach((color, idx) => {
              const offset = idx / Math.max(1, stops.length - 1);
              grad.addColorStop(offset, color);
            });
            return grad;
          }
          return textConf.color;
        };

        const activeFill = getTextFillStyle(Math.min(totalTextW, maxLimitPx), fontSizePx);
        const strokePos = textConf.strokePosition || 'outside';

        // Reusable helper to render text with Outside, Inside, or Center stroke
        const renderTextWithStroke = (
          targetCtx: CanvasRenderingContext2D,
          str: string,
          x: number,
          y: number,
          pos: 'outside' | 'inside' | 'center',
          strW: number
        ) => {
          if (cumulativeStrokes.length === 0) {
            targetCtx.fillStyle = activeFill;
            targetCtx.fillText(str, x, y);
            return;
          }

          if (pos === 'inside') {
            // Inside Stroke: Render fill, then stroke with source-atop clipping on offscreen canvas
            const pad = Math.max(16, Math.ceil(runningWidth * 2));
            const offW = Math.max(2, Math.ceil(strW + pad * 2));
            const offH = Math.max(2, Math.ceil(fontSizePx * 1.6 + pad * 2));
            const offCanvas = document.createElement('canvas');
            offCanvas.width = offW;
            offCanvas.height = offH;
            const offCtx = offCanvas.getContext('2d');
            if (offCtx) {
              offCtx.font = targetCtx.font;
              offCtx.textAlign = 'center';
              offCtx.textBaseline = 'middle';
              offCtx.lineJoin = 'round';
              offCtx.lineCap = 'round';
              const ox = offW / 2;
              const oy = offH / 2;

              // 1. Draw fill first
              offCtx.fillStyle = activeFill;
              offCtx.fillText(str, ox, oy);

              // 2. Stroke with source-atop (keeps stroke strictly inside text glyphs)
              offCtx.globalCompositeOperation = 'source-atop';
              for (let sIdx = cumulativeStrokes.length - 1; sIdx >= 0; sIdx--) {
                const s = cumulativeStrokes[sIdx];
                offCtx.strokeStyle = getStrokeFillStyle(offCtx, s, strW, fontSizePx, '#000000');
                offCtx.lineWidth = s.cumulativePx * 2;
                offCtx.strokeText(str, ox, oy);
              }

              // 3. Draw onto target context with exact alignment offset
              let drawOffX = x - ox;
              if (targetCtx.textAlign === 'left') {
                drawOffX = x - (ox - strW / 2);
              } else if (targetCtx.textAlign === 'right') {
                drawOffX = x - (ox + strW / 2);
              }
              targetCtx.drawImage(offCanvas, drawOffX, y - oy);
            } else {
              targetCtx.fillStyle = activeFill;
              targetCtx.fillText(str, x, y);
            }
          } else if (pos === 'center') {
            // Center Stroke: fill first, then stroke with exact lineWidth
            targetCtx.fillStyle = activeFill;
            targetCtx.fillText(str, x, y);
            for (let sIdx = cumulativeStrokes.length - 1; sIdx >= 0; sIdx--) {
              const s = cumulativeStrokes[sIdx];
              targetCtx.strokeStyle = getStrokeFillStyle(targetCtx, s, strW, fontSizePx, '#000000');
              targetCtx.lineWidth = s.cumulativePx;
              targetCtx.strokeText(str, x, y);
            }
          } else {
            // Outside Stroke (default): stroke first with 2x width, then fill on top
            for (let sIdx = cumulativeStrokes.length - 1; sIdx >= 0; sIdx--) {
              const s = cumulativeStrokes[sIdx];
              targetCtx.strokeStyle = getStrokeFillStyle(targetCtx, s, strW, fontSizePx, '#000000');
              targetCtx.lineWidth = s.cumulativePx * 2;
              targetCtx.strokeText(str, x, y);
            }
            targetCtx.fillStyle = activeFill;
            targetCtx.fillText(str, x, y);
          }
        };

        const isVertical = !!textConf.isVertical;
        const vAlign = textConf.verticalAlign || 'top';
        const charStep = fontSizePx * 1.08;
        const vertSpacing = spacingPx;
        const totalColumnH = (chars.length * charStep) + (Math.max(0, chars.length - 1) * vertSpacing);
        const maxCharW = Math.max(...chars.map(c => ctx.measureText(c).width), fontSizePx * 0.6);
        const maxLimitHPx = ((textConf.maxH ?? 18) / 30) * heightPx;
        const vertFitRatio = totalColumnH > maxLimitHPx ? (maxLimitHPx / totalColumnH) : 1;
        const effCharStep = charStep * vertFitRatio;
        const effVertSpacing = vertSpacing * vertFitRatio;
        const effTotalColumnH = totalColumnH * vertFitRatio;

        if (isVertical) {
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          for (let i = 0; i < chars.length; i++) {
            const char = chars[i];
            let charY = textY + (effCharStep / 2) + i * (effCharStep + effVertSpacing);
            if (vAlign === 'bottom') {
              charY = textY - effTotalColumnH + (effCharStep / 2) + i * (effCharStep + effVertSpacing);
            } else if (vAlign === 'center') {
              charY = textY - (effTotalColumnH / 2) + (effCharStep / 2) + i * (effCharStep + effVertSpacing);
            }

            ctx.save();
            ctx.translate(targetX, charY);
            if (vertFitRatio < 1) {
              ctx.scale(vertFitRatio, vertFitRatio);
            }
            renderTextWithStroke(ctx, char, 0, 0, strokePos, maxCharW * vertFitRatio);
            ctx.restore();
          }
          ctx.restore();
        } else if (textConf.effect === 'arch') {
          // Circular arched text bending concave (ends down)
          const curveAmount = Math.max(5, Math.min(100, textConf.curveAmount ?? 35));
          const radius = Math.max(fontSizePx * 1.5, heightPx * (16 / curveAmount));

          const fitRatio = totalTextW > maxLimitPx ? (maxLimitPx / totalTextW) : 1;
          const effSpacing = spacingPx * fitRatio;
          const effCharWidths = charWidths.map(w => w * fitRatio);
          const effTotalW = totalTextW * fitRatio;

          let runningDist = 0;
          const charAngles: number[] = [];
          for (let i = 0; i < chars.length; i++) {
            const cw = effCharWidths[i];
            const centerDist = runningDist + (cw / 2) - (effTotalW / 2);
            charAngles.push(centerDist / radius);
            runningDist += cw + effSpacing;
          }

          ctx.save();
          ctx.translate(targetX, textY + radius);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          for (let i = 0; i < chars.length; i++) {
            const char = chars[i];
            const angle = charAngles[i];
            ctx.save();
            ctx.rotate(angle);
            if (fitRatio < 1) {
              ctx.scale(fitRatio, 1);
            }
            renderTextWithStroke(ctx, char, 0, -radius, strokePos, fontSizePx * 1.5);
            ctx.restore();
          }
          ctx.restore();
        } else {
          // Standard straight text
          const fitRatio = totalTextW > maxLimitPx ? (maxLimitPx / totalTextW) : 1;
          ctx.save();
          ctx.translate(targetX, textY);
          if (fitRatio < 1) {
            ctx.scale(fitRatio, 1);
          }

          if (spacingPx <= 0) {
            ctx.textAlign = align;
            ctx.textBaseline = 'middle';
            renderTextWithStroke(ctx, displayName, 0, 0, strokePos, totalTextW);
          } else {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            let startX = 0;
            if (align === 'center') {
              startX = -totalTextW / 2;
            } else if (align === 'right') {
              startX = -totalTextW;
            } else {
              startX = 0;
            }

            let currX = startX;
            for (let i = 0; i < chars.length; i++) {
              const char = chars[i];
              const cw = charWidths[i];
              const charCenterX = currX + cw / 2;
              renderTextWithStroke(ctx, char, charCenterX, 0, strokePos, cw);
              currX += cw + spacingPx;
            }
          }
          ctx.restore();
        }
        ctx.restore();
      };

      const drawOverlays = () => {
        const hideOverlays = activeMeta.blankKit;
        const isNameEnabled = conf.nameConfig.enabled;
        const isNumEnabled = conf.numberConfig.enabled;

        // Draw Name overlay if enabled
        if (!hideOverlays && isNameEnabled && item.playerName && item.playerName !== "BLANK") {
          const textX = conf.nameConfig.xPos !== undefined ? (conf.nameConfig.xPos / 100) * widthPx : widthPx / 2;
          const textY = (conf.nameConfig.yPos / 100) * heightPx;
          // Scale maxLimitPx proportionally to reference width (22in) so scaling across sizes (18 to 60) stays proportional
          const maxLimitPx = (conf.nameConfig.maxW / 22) * widthPx;
          const effectiveNameConfig = item.nameFont ? { ...conf.nameConfig, fontFamily: item.nameFont } : conf.nameConfig;
          drawSingleText(item.playerName, effectiveNameConfig, textX, textY, maxLimitPx);
        }

        // Draw Number overlay if enabled
        if (!hideOverlays && isNumEnabled && item.playerNum) {
          const textX = conf.numberConfig.xPos !== undefined ? (conf.numberConfig.xPos / 100) * widthPx : widthPx / 2;
          const textY = (conf.numberConfig.yPos / 100) * heightPx;
          // Scale maxLimitPx proportionally to reference width (22in) so scaling across sizes (18 to 60) stays proportional
          const maxLimitPx = (conf.numberConfig.maxW / 22) * widthPx;
          const effectiveNumberConfig = item.numberFont ? { ...conf.numberConfig, fontFamily: item.numberFont } : conf.numberConfig;
          drawSingleText(item.playerNum, effectiveNumberConfig, textX, textY, maxLimitPx);
        }

        // Draw customizable Size Tag (Top Left)
        const sizeTagConf = conf.sizeTagConfig || { enabled: true, yPos: 4, fontSize: 26, color: '#ff1744', strokeColor: '#ffffff', strokeWidth: 3, fontFamily: 'OldSport02AthleticNcv-E0gj', maxW: 10, caseType: 'uppercase', effect: 'none', align: 'left' };
        if (sizeTagConf.enabled && item.panelType !== 'a4-print') {
          ctx.save();
          // Smart normalized size tag font (reference pt scaled with panel width relative to Size 40)
          const basePt = sizeTagConf.fontSize || 26;
          const fontSizePx = Math.max(8, Math.round(((basePt / 72) * scaleDpi) * relW));
          ctx.font = `bold ${fontSizePx}px "${sizeTagConf.fontFamily}", Impact, sans-serif`;

          const align = sizeTagConf.align || 'left';
          ctx.textAlign = align;
          ctx.textBaseline = 'top';
          ctx.lineJoin = 'round';

          const offsetX = Math.max(4, Math.round(0.06 * scaleDpi * relW));
          const offsetY = Math.max(4, Math.round(0.05 * scaleDpi * relH));
          
          let targetX = offsetX;
          if (align === 'center') {
            targetX = widthPx / 2;
          } else if (align === 'right') {
            targetX = widthPx - offsetX;
          }

          let drawX = targetX;
          let spacingPx = 0;

          if (sizeTagConf.letterSpacing !== undefined) {
            spacingPx = Math.round(sizeTagConf.letterSpacing * scaleDpi * relW);
            ctx.letterSpacing = `${spacingPx}px`;
            if (align === 'center') {
              drawX += spacingPx / 2;
            } else if (align === 'right') {
              drawX += spacingPx;
            }
          }

          if (sizeTagConf.effect === 'shadow') {
            ctx.shadowColor = 'rgba(0,0,0,0.6)';
            ctx.shadowBlur = 4 * (scaleDpi / 100) * relW;
            ctx.shadowOffsetX = 2 * (scaleDpi / 100) * relW;
            ctx.shadowOffsetY = 2 * (scaleDpi / 100) * relW;
          }

          // Calculate total quantity for this size in the roster order
          let sizeQty = 0;
          if (item.panelType === 'front') {
            if (item.withoutLogoFront) {
              const matchingRecords = activeRecords.filter(r => (r.size || '').trim() === (item.size || '').trim() && r.withoutLogoFront);
              sizeQty = matchingRecords.reduce((acc, r) => acc + (r.qty || 1), 0);
            } else {
              const matchingRecords = activeRecords.filter(r => (r.size || '').trim() === (item.size || '').trim() && !r.withoutLogoFront);
              sizeQty = matchingRecords.reduce((acc, r) => acc + (r.qty || 1), 0);
            }
          } else {
            const matchingRecords = activeRecords.filter(r => (r.size || '').trim() === (item.size || '').trim());
            sizeQty = matchingRecords.reduce((acc, r) => acc + (r.qty || 1), 0);
          }

          const qtyVal = (typeof item.qty === 'number' && item.qty > 0) ? item.qty : (sizeQty > 0 ? sizeQty : 1);

          // Requirement: Format size watermark without spaces as "40=2", or "40=2 NL" for Without Logo front.
          // For merged sleeves AND full sleeves (sleeveType === 'full'), direction is already placed on the right side of the canvas (FULL LEFT SLEEVE / FULL RIGHT SLEEVE), so do NOT add Left or Right tag next to quantity!
          let sizeQtyText = `${item.size}=${qtyVal}`;
          if (item.panelType === 'front' && item.withoutLogoFront) {
            sizeQtyText = `${item.size}=${qtyVal} NL`;
          } else if (item.isMergedSleeve || item.panelType === 'sleeve-merged' || item.sleeveType === 'full') {
            sizeQtyText = `${item.size}=${qtyVal}`;
          } else if (item.panelType === 'sleeve-left') {
            sizeQtyText = `${item.size}=${qtyVal} Left`;
          } else if (item.panelType === 'sleeve-right') {
            sizeQtyText = `${item.size}=${qtyVal} Right`;
          }
          const templateText = sizeTagConf.text || '{size}';
          const displayText = templateText.includes('{size}')
            ? templateText.replace('{size}', sizeQtyText)
            : sizeQtyText;

          // Slightly compressed width of size tag (0.80x scale) so it takes up less space
          ctx.scale(0.80, 1.0);
          const compressedDrawX = drawX / 0.80;

          const sw = sizeTagConf.strokeWidth > 0 ? sizeTagConf.strokeWidth : 3;
          const swPx = Math.max(1, Math.round(((sw / 72) * scaleDpi) * relW));

          ctx.strokeStyle = sizeTagConf.strokeColor || '#ffffff';
          ctx.lineWidth = swPx * 2;
          ctx.strokeText(displayText, compressedDrawX, offsetY);

          ctx.fillStyle = sizeTagConf.color || '#ff1744';
          ctx.fillText(displayText, compressedDrawX, offsetY);
          ctx.restore();
        }

        // Draw center tick marks and corner watermark text labels
        drawTechnicalMarks();

        // Draw FiveNest Woven Label Tag (Upright, 0.50 in from Right side, 0.05 in from Bottom edge, FIXED 1" x 0.4" on ALL sizes)
        if (includeWatermarkLogo && item.panelType === 'front') {
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          // FIXED physical dimensions: 1.00" x 0.40" (identical physical size on all panels 18 to 60)
          const physicalPatchW = 1.00; // in inches
          const physicalPatchH = 0.40; // in inches
          const patchW = Math.round(physicalPatchW * scaleDpi);
          const patchH = Math.round(physicalPatchH * scaleDpi);

          // EXACT Placement: 0.50 inches from Right edge and 0.05 inches from Bottom edge
          const marginFromRight = Math.round(0.50 * scaleDpi);
          const marginFromBottom = Math.round(0.05 * scaleDpi);

          const drawX = widthPx - marginFromRight - patchW;
          const drawY = heightPx - marginFromBottom - patchH;

          ctx.globalAlpha = 1.0;

          if (fivenestLabelTagImageInstance && fivenestLabelTagImageInstance.complete && fivenestLabelTagImageInstance.naturalWidth > 0) {
            ctx.drawImage(fivenestLabelTagImageInstance, drawX, drawY, patchW, patchH);
          } else if (fivenestLogoImageInstance && fivenestLogoImageInstance.complete && fivenestLogoImageInstance.naturalWidth > 0) {
            ctx.drawImage(fivenestLogoImageInstance, drawX, drawY, patchW, patchH);
          }

          ctx.restore();
        }

        // Draw Test Mode watermark if active
        if (testMode) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 23, 68, 0.18)';
          ctx.fillStyle = 'rgba(255, 23, 68, 0.12)';
          ctx.lineWidth = Math.round(3 * (scaleDpi / 100));
          ctx.font = `bold ${Math.round(28 * (scaleDpi / 100))}px system-ui`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          
          ctx.translate(widthPx / 2, heightPx / 2);
          ctx.rotate(-Math.PI / 4);
          
          ctx.fillText("TEST COPY - 72 DPI ONLY", 0, -45 * (scaleDpi / 100));
          ctx.fillText("NOT FOR PRODUCTION PRINTING", 0, 0);
          ctx.fillText("FIVENEST WEB STUDIO DEMO", 0, 45 * (scaleDpi / 100));
          
          ctx.strokeText("TEST COPY - 72 DPI ONLY", 0, -45 * (scaleDpi / 100));
          ctx.strokeText("NOT FOR PRODUCTION PRINTING", 0, 0);
          ctx.strokeText("FIVENEST WEB STUDIO DEMO", 0, 45 * (scaleDpi / 100));
          ctx.restore();
        }
      };

      // 1. Draw Template Artwork
      let bgUrl = conf.uploadedFileUrl;
      let isUploadBg = conf.backgroundType === 'upload';

      if (item.panelType === 'front' && item.withoutLogoFront) {
        const noLogoUrl = activeMeta?.frontWithoutLogoUrl || (activeConfig?.front as any)?.uploadedFileNoLogoUrl;
        if (noLogoUrl) {
          bgUrl = noLogoUrl;
          isUploadBg = true;
        }
      }

      if (item.panelType.startsWith('sleeve')) {
        const leftConf = activeConfig?.sleeveLeft;
        const rightConf = activeConfig?.sleeveRight;
        const activeSleeve = (item.panelType === 'sleeve-right' && (rightConf?.uploadedFileUrl || rightConf?.uploadedFileFullUrl || rightConf?.uploadedFileHalfUrl))
          ? rightConf
          : leftConf;

        bgUrl = item.sleeveType === 'full'
          ? (activeSleeve?.uploadedFileFullUrl || activeSleeve?.uploadedFileUrl || conf.uploadedFileFullUrl || conf.uploadedFileUrl)
          : (activeSleeve?.uploadedFileHalfUrl || activeSleeve?.uploadedFileUrl || conf.uploadedFileHalfUrl || conf.uploadedFileUrl);

        if (bgUrl || activeSleeve?.backgroundType === 'upload') {
          isUploadBg = true;
        }
      }

      const leftLogo = item.withoutLogoFront ? null : conf.leftChestLogo;
      const rightLogo = item.withoutLogoFront ? null : conf.rightChestLogo;
      const torsoLogo = item.withoutLogoFront ? null : conf.torsoLogo;
      const bottomLeftLogo = item.withoutLogoFront ? null : conf.bottomLeftLogo;

      const loadAllImages = async () => {
        const images: { 
          bg?: HTMLImageElement; 
          leftLogo?: HTMLImageElement; 
          rightLogo?: HTMLImageElement; 
          torsoLogo?: HTMLImageElement; 
          bottomLeftLogo?: HTMLImageElement;
          sleeveStripe?: HTMLImageElement 
        } = {};
        const promises: Promise<void>[] = [];

        if ((isUploadBg || conf.backgroundType === 'upload') && bgUrl) {
          promises.push(
            getCachedImage(bgUrl).then(img => { if (img) images.bg = img; })
          );
        }

        if (leftLogo?.enabled && leftLogo?.uploadedUrl) {
          promises.push(
            getCachedImage(leftLogo.uploadedUrl).then(img => { if (img) images.leftLogo = img; })
          );
        }

        if (rightLogo?.enabled && rightLogo?.uploadedUrl) {
          promises.push(
            getCachedImage(rightLogo.uploadedUrl).then(img => { if (img) images.rightLogo = img; })
          );
        }

        if (torsoLogo?.enabled && torsoLogo?.uploadedUrl) {
          promises.push(
            getCachedImage(torsoLogo.uploadedUrl).then(img => { if (img) images.torsoLogo = img; })
          );
        }

        if (bottomLeftLogo?.enabled && bottomLeftLogo?.uploadedUrl) {
          promises.push(
            getCachedImage(bottomLeftLogo.uploadedUrl).then(img => { if (img) images.bottomLeftLogo = img; })
          );
        }

        if ((item.panelType === 'sleeve-left' || item.panelType === 'sleeve-right') && activeConfig?.trim?.sleeveStripe?.enabled === true && activeConfig?.trim?.sleeveStripe?.uploadedUrl) {
          promises.push(
            getCachedImage(activeConfig.trim.sleeveStripe.uploadedUrl).then(img => { if (img) images.sleeveStripe = img; })
          );
        }

        await Promise.all(promises);
        return images;
      };

      loadAllImages().then(images => {
        // Draw background
        if (images.bg) {
          ctx.fillStyle = conf.generatedColor1 || '#ffffff';
          ctx.fillRect(0, 0, widthPx, heightPx);

          // For sleeves, enforce background dimensions matching actual sleeve item dimensions to prevent cropping
          let targetBgW = item.w;
          let targetBgH = item.h;
          if (conf.bgWidth !== undefined && !item.panelType.startsWith('sleeve')) {
            targetBgW = conf.bgWidth;
          }
          if (conf.bgHeight !== undefined && !item.panelType.startsWith('sleeve')) {
            targetBgH = conf.bgHeight;
          }

          const bgW = targetBgW * scaleDpi;
          const bgH = targetBgH * scaleDpi;
          const bgX = (conf.bgX !== undefined ? conf.bgX : 0) * scaleDpi;
          const bgY = (conf.bgY !== undefined ? conf.bgY : 0) * scaleDpi;

          ctx.save();
          ctx.globalAlpha = conf.bgOpacity !== undefined ? conf.bgOpacity : 1;
          ctx.translate(bgX + bgW / 2, bgY + bgH / 2);
          if (conf.bgRotation) {
            ctx.rotate((conf.bgRotation * Math.PI) / 180);
          }
          ctx.scale(conf.bgFlipX ? -1 : 1, conf.bgFlipY ? -1 : 1);
          ctx.drawImage(images.bg, -bgW / 2, -bgH / 2, bgW, bgH);
          ctx.restore();
        } else {
          // Render generated vectors at high-res
          const c1 = conf.generatedColor1 || '#ffffff';
          const c2 = conf.generatedColor2 || '#1D4ED8';
          const style = conf.generatedStyle || 'solid';

          if (style === 'solid') {
            ctx.fillStyle = c1;
            ctx.fillRect(0, 0, widthPx, heightPx);
          } else if (style === 'gradient-linear-tb' || style === 'gradient-linear-lr' || style === 'gradient-linear-diag' || style === 'gradient-radial' || style === 'neon-gradient') {
            let gradient: CanvasGradient;
            if (style === 'gradient-linear-tb') {
              gradient = ctx.createLinearGradient(0, 0, 0, heightPx);
            } else if (style === 'gradient-linear-lr') {
              gradient = ctx.createLinearGradient(0, 0, widthPx, 0);
            } else if (style === 'gradient-linear-diag') {
              gradient = ctx.createLinearGradient(0, 0, widthPx, heightPx);
            } else {
              gradient = ctx.createRadialGradient(widthPx / 2, heightPx / 2, 20, widthPx / 2, heightPx / 2, Math.max(widthPx, heightPx) * 0.7);
            }

            if (conf.gradientStops && conf.gradientStops.length >= 2) {
              const sortedStops = [...conf.gradientStops].sort((a: any, b: any) => a.offset - b.offset);
              sortedStops.forEach((s: any) => {
                const clamped = Math.max(0, Math.min(1, s.offset / 100));
                gradient.addColorStop(clamped, s.color);
              });
            } else {
              gradient.addColorStop(0, c1);
              gradient.addColorStop(1, c2);
            }
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, widthPx, heightPx);
          } else if (style === 'classic-stripes') {
            ctx.fillStyle = c2;
            ctx.fillRect(0, 0, widthPx, heightPx);
            
            ctx.fillStyle = c1;
            ctx.beginPath();
            const stripeW = widthPx * 0.15;
            for (let i = -widthPx; i < widthPx + heightPx; i += stripeW * 2) {
              ctx.moveTo(i, 0);
              ctx.lineTo(i + stripeW, 0);
              ctx.lineTo(i - heightPx + stripeW, heightPx);
              ctx.lineTo(i - heightPx, heightPx);
            }
            ctx.fill();
          } else if (style === 'camo-glow') {
            ctx.fillStyle = '#111';
            ctx.fillRect(0, 0, widthPx, heightPx);
            
            ctx.fillStyle = c1;
            ctx.beginPath();
            ctx.arc(widthPx * 0.3, heightPx * 0.25, widthPx * 0.2, 0, Math.PI * 2);
            ctx.arc(widthPx * 0.7, heightPx * 0.75, widthPx * 0.35, 0, Math.PI * 2);
            ctx.fill();
            
            ctx.fillStyle = c2;
            ctx.beginPath();
            ctx.arc(widthPx * 0.8, heightPx * 0.25, widthPx * 0.15, 0, Math.PI * 2);
            ctx.arc(widthPx * 0.2, heightPx * 0.8, widthPx * 0.25, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = item.panelType === 'a4-print' ? '#ffffff' : (c1 || '#ffffff');
            ctx.fillRect(0, 0, widthPx, heightPx);
          }
        }

        // ── SLEEVE STRIPE AT BOTTOM (Height: 2.0 inches fixed, Width: fits sleeve panel) ──
        if (item.panelType === 'sleeve-left' || item.panelType === 'sleeve-right') {
          const stripeConf = activeConfig?.trim?.sleeveStripe;
          if (stripeConf && stripeConf.enabled === true && (stripeConf.color || stripeConf.uploadedUrl || stripeConf.gradientStops)) {
            // Exactly 2.0 inches fixed height across ALL sizes 18 to 60!
            const stripeHInches = stripeConf.height || 2.0;
            const stripeHPx = Math.round(stripeHInches * scaleDpi);
            const stripeYPx = heightPx - stripeHPx;
            const stripeWPx = widthPx; // Fits panel width for this specific graded size!

            if (images.sleeveStripe) {
              ctx.drawImage(images.sleeveStripe, 0, stripeYPx, stripeWPx, stripeHPx);
            } else if (stripeConf.fillType === 'gradient' || (stripeConf.gradientStops && stripeConf.gradientStops.length >= 2)) {
              let grad: CanvasGradient;
              const style = stripeConf.gradientStyle || 'gradient-linear-lr';
              if (style === 'gradient-linear-lr') {
                grad = ctx.createLinearGradient(0, stripeYPx, stripeWPx, stripeYPx);
              } else if (style === 'gradient-linear-tb') {
                grad = ctx.createLinearGradient(0, stripeYPx, 0, stripeYPx + stripeHPx);
              } else if (style === 'gradient-linear-diag') {
                grad = ctx.createLinearGradient(0, stripeYPx, stripeWPx, stripeYPx + stripeHPx);
              } else {
                grad = ctx.createRadialGradient(stripeWPx / 2, stripeYPx + stripeHPx / 2, 5, stripeWPx / 2, stripeYPx + stripeHPx / 2, Math.max(stripeWPx, stripeHPx) * 0.6);
              }

              const stops = stripeConf.gradientStops && stripeConf.gradientStops.length >= 2
                ? [...stripeConf.gradientStops].sort((a: any, b: any) => a.offset - b.offset)
                : [
                    { color: stripeConf.color || '#171717', offset: 0 },
                    { color: '#ffffff', offset: 100 }
                  ];

              stops.forEach((s: any) => {
                const clamped = Math.max(0, Math.min(1, s.offset / 100));
                grad.addColorStop(clamped, s.color);
              });
              ctx.fillStyle = grad;
              ctx.fillRect(0, stripeYPx, stripeWPx, stripeHPx);
            } else if (stripeConf.color) {
              ctx.fillStyle = stripeConf.color;
              ctx.fillRect(0, stripeYPx, stripeWPx, stripeHPx);
            }
          }
        }

        // Draw customizable logos (Left Chest, Right Chest, Torso)
        const drawLogo = (logoConf: any, logoImg: HTMLImageElement | undefined, isTorso: boolean = false) => {
          if (logoConf && logoConf.enabled) {
            const safeW = typeof logoConf.width === 'number' ? logoConf.width : 2.5;
            const safeH = typeof logoConf.height === 'number' ? logoConf.height : 2.5;
            const safeX = typeof logoConf.xPos === 'number' ? logoConf.xPos : 0;
            const safeY = typeof logoConf.yPos === 'number' ? logoConf.yPos : 0;

            if (isTorso && logoConf.text && logoConf.text.trim()) {
              ctx.save();
              const logoX = Math.round(safeX * scaleDpi);
              const logoY = Math.round(safeY * scaleDpi);
              const maxW = Math.round(safeW * scaleDpi);
              const logoH = Math.round(safeH * scaleDpi);

              ctx.font = `bold ${logoH}px OldSport02AthleticNcv-E0gj, Impact, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillStyle = '#ffffff';
              ctx.strokeStyle = '#000000';
              ctx.lineWidth = Math.max(1, Math.round(0.06 * logoH));

              ctx.strokeText(logoConf.text, logoX, logoY, maxW);
              ctx.fillText(logoConf.text, logoX, logoY, maxW);
              ctx.restore();
              return;
            }

            if (logoImg) {
              ctx.save();
              const logoW = Math.round(safeW * scaleDpi);
              const logoH = Math.round(safeH * scaleDpi);
              const logoX = Math.round(safeX * scaleDpi) - Math.round(logoW / 2);
              const logoY = Math.round(safeY * scaleDpi) - Math.round(logoH / 2);
              ctx.drawImage(logoImg, logoX, logoY, logoW, logoH);
              ctx.restore();
            }
          }
        };

        drawLogo(leftLogo, images.leftLogo);
        drawLogo(rightLogo, images.rightLogo);
        drawLogo(torsoLogo, images.torsoLogo, true);
        drawLogo(bottomLeftLogo, images.bottomLeftLogo);

        // Draw overlays
        drawOverlays();

        // Draw Panel Outline border (Default ON: 2px black cut outline on Front, Back & Sleeves)
        const outlineCfg = activeConfig?.panelOutline || { enabled: true, color: '#000000', widthPx: 2 };
        const isOutlinePanel =
          item.panelType === 'front' ||
          item.panelType === 'back' ||
          item.panelType === 'sleeve-left' ||
          item.panelType === 'sleeve-right';

        if (isOutlinePanel && (outlineCfg.enabled ?? true)) {
          const basePx = Math.max(0.5, Number(outlineCfg.widthPx ?? 2));
          const lw = Math.max(basePx, Math.round(basePx * (scaleDpi / 96)));
          ctx.save();
          ctx.strokeStyle = outlineCfg.color || '#000000';
          ctx.lineWidth = lw;
          ctx.strokeRect(lw / 2, lw / 2, widthPx - lw, heightPx - lw);
          ctx.restore();
        }

        resolve(canvas);
      });
    });
  };

  const getBillingMetrics = (
    overrideRecords?: PlayerRecord[],
    overrideMeta?: OrderMetadata,
    overrideConfig?: ArtDesignConfig
  ) => {
    const activeRecs = overrideRecords || records;
    const activeMeta = overrideMeta || metadata;
    const activeCfg = overrideConfig || designConfig;

    const gridValues = activeMeta.manualGrid ? Object.values(activeMeta.manualGrid) : [];
    const gridJerseyCount = gridValues.reduce(
      (acc: number, v: any) => acc + (Number(v?.fb) || 0) + (Number(v?.full) || 0),
      0
    );
    const gridSizeCount = gridValues.filter(
      (v: any) => (Number(v?.fb) || 0) + (Number(v?.full) || 0) > 0
    ).length;

    const nonSleeveRecords = activeRecs.filter(r => r.name?.toUpperCase() !== 'SLEEVE');
    const recordsJerseyCount = nonSleeveRecords.reduce((acc, r) => acc + (Number(r.qty) || 1), 0);
    const recordsSizeCount = new Set(nonSleeveRecords.map(r => r.size).filter(Boolean)).size;

    let totalJerseys = 0;
    if (activeMeta.manualMode && gridJerseyCount > 0) {
      totalJerseys = gridJerseyCount;
    } else if (recordsJerseyCount > 0) {
      totalJerseys = recordsJerseyCount;
    } else if (gridJerseyCount > 0) {
      totalJerseys = gridJerseyCount;
    }

    const exportItems = getItemsToExport(activeCfg, activeRecs, activeMeta);
    const a4Count = exportItems.filter(i => i.panelType === 'a4-print').length;

    if (totalJerseys === 0) {
      const backCount = exportItems.filter(i => i.panelType === 'back').length;
      const frontCount = exportItems.filter(i => i.panelType === 'front').length;
      totalJerseys = backCount > 0 ? backCount : frontCount;
    }

    // Quick Size Entry mode: charge strictly by number of distinct sizes (with Front+Back or Full Sleeve qty > 0)
    // regardless of total jersey quantity or Individual Export F&B toggle
    const isPureManualRecords = nonSleeveRecords.length > 0 && nonSleeveRecords.every(
      r => r.id?.startsWith('manual-fb-') || r.id?.startsWith('manual-full-')
    );
    const isQuickSizeBilling = Boolean(activeMeta.manualMode || isPureManualRecords);

    let quickSizeCount = 0;
    if (isQuickSizeBilling) {
      if (gridSizeCount > 0) {
        quickSizeCount = gridSizeCount;
      } else if (recordsSizeCount > 0) {
        quickSizeCount = recordsSizeCount;
      } else {
        const backSizes = new Set(exportItems.filter(i => i.panelType === 'back').map(i => i.size));
        const frontSizes = new Set(exportItems.filter(i => i.panelType === 'front').map(i => i.size));
        quickSizeCount = backSizes.size > 0 ? backSizes.size : frontSizes.size;
      }
    }

    const billableUnits = isQuickSizeBilling ? quickSizeCount : totalJerseys;

    return {
      isQuickSizeBilling,
      totalJerseys,
      quickSizeCount,
      billableUnits,
      a4Count,
      exportItems
    };
  };

  const logPrintProductionExportBillingEntry = (
    billedQty: number,
    overrideMeta?: OrderMetadata,
    physicalJerseyCount?: number,
    overrideConfig?: ArtDesignConfig,
    overrideRecords?: PlayerRecord[]
  ) => {
    const activeMeta = overrideMeta || metadata;
    const physicalCount = physicalJerseyCount ?? billedQty;
    try {
      const isOwnerExempt = currentUser?.email?.toLowerCase().trim() === 'fivenest.india@gmail.com';
      const userSub = (currentUser as any)?.subscription || getSavedSubscription();
      const activeRate = getUserJerseyRate(userSub, includeWatermarkLogo, isOwnerExempt);
      const cleanCust = activeMeta?.customerName?.trim() || "Deep Textile";
      const cleanFile = activeMeta?.fileName?.trim() 
        ? activeMeta.fileName.trim() 
        : (activeMeta?.customerName?.trim() 
            ? `${activeMeta.customerName.trim()} - ${physicalCount} jersey data` 
            : `Blue Dragon XI (${physicalCount} Jerseys)`);

      const entry = recordBillingExport({
        customerName: cleanCust,
        fileName: cleanFile,
        whatsapp: activeMeta?.whatsapp?.trim() || "",
        qty: billedQty >= 0 ? billedQty : 0,
        rate: activeRate,
        designCharges: activeMeta?.designCharges !== undefined ? activeMeta.designCharges : 0,
        status: "Pending"
      }, currentUser?.email);

      // Record export event for live counter on main page & admin dashboard
      try {
        const items = getItemsToExport(overrideConfig, overrideRecords, activeMeta);
        const actualFileCount = items.length > 0 ? items.length : Math.max(1, physicalCount * 4);
        recordExportEvent({
          fileCount: actualFileCount,
          jerseyCount: physicalCount > 0 ? physicalCount : 1,
          customerName: cleanCust,
          orderNum: activeMeta?.orderNum || '01',
          exportType: exportFormat || 'jpg',
          userEmail: currentUser?.email || 'guest'
        }).catch(err => console.warn("Live export tracker warning:", err));
      } catch (trackerErr) {
        console.warn("Could not record live export count:", trackerErr);
      }

      console.log(`[FiveNest] Logged billing entry: ${entry.orderCode} (${entry.customerName}) for user: ${currentUser?.email || 'guest'}`);
    } catch (err) {
      console.error("Failed to log print export billing entry:", err);
    }
  };

  const calculateCost = (
    overrideRecords?: PlayerRecord[],
    overrideMeta?: OrderMetadata,
    overrideConfig?: ArtDesignConfig
  ) => {
    const isOwnerExempt = currentUser?.email?.toLowerCase().trim() === 'fivenest.india@gmail.com';
    if (isOwnerExempt) return 0;

    const userSub = (currentUser as any)?.subscription || getSavedSubscription();
    const activeRate = getUserJerseyRate(userSub, includeWatermarkLogo, isOwnerExempt);
    const { billableUnits, a4Count } = getBillingMetrics(overrideRecords, overrideMeta, overrideConfig);

    // Quick Size mode charges (number of active sizes × activeRate); CSV/Player mode charges (total jerseys × activeRate)
    return (billableUnits * activeRate) + (a4Count * 0.50);
  };

  // Reusable multi-job / single-job export engine
  const executeExportJobPackage = async (
    jobConfig: ArtDesignConfig,
    jobRecords: PlayerRecord[],
    jobMeta: OrderMetadata,
    jobName: string,
    onProgress?: (statusText: string, progressPct: number) => void
  ): Promise<boolean> => {
    setIsExporting(true);
    setExportProgressPct(0);
    const setStatus = (txt: string, pct?: number) => {
      setExportProgress(txt);
      if (pct !== undefined) setExportProgressPct(pct);
      if (onProgress) onProgress(txt, pct !== undefined ? pct : 0);
    };

    setStatus("Initializing high-resolution rendering...", 0);

    try {
      if (document.fonts) {
        await document.fonts.ready;
      }

      const { 
        frontHasArtwork: fHas, 
        backHasArtwork: bHas, 
        sleeveHasArtwork: sHas, 
        a4HasArtwork: a4Has, 
        collarHasArtwork: cHas 
      } = checkArtworkUploadStatus(jobConfig, jobMeta);

      const items = getItemsToExport(jobConfig, jobRecords, jobMeta);
      const totalPieces = items.length;
      if (totalPieces === 0) {
        throw new Error(`No printable panels found for "${jobName}". Please verify that artwork is uploaded.`);
      }

      // Determine billable units (number of sizes in Quick Size mode; typed jersey qty in CSV/Player mode)
      const { billableUnits: billedUnitCount, totalJerseys: physicalJerseyCount } = getBillingMetrics(
        jobRecords,
        jobMeta,
        jobConfig
      );

      let activeDpi = testMode ? 72 : dpi;
      const cleanCust = (jobMeta.customerName || jobName || "Job").replace(/[\/\\:*?"<>|]/g, "_").trim() || "Unknown";
      const cleanOrder = (jobMeta.orderNum || "01").replace(/[\/\\:*?"<>|]/g, "_").trim() || "01";

      const frontOverlaysChecked = (jobConfig.front.nameConfig.enabled || jobConfig.front.numberConfig.enabled) && !jobMeta.blankKit;
      const backOverlaysChecked = (jobConfig.back.nameConfig.enabled || jobConfig.back.numberConfig.enabled) && !jobMeta.blankKit;
      const a4OverlaysChecked = (jobConfig.a4Print.nameConfig.enabled || jobConfig.a4Print.numberConfig.enabled) && !jobMeta.blankKit;

      const hasRealPlayerNamesOrNumbers = jobRecords.some(r => {
        const n = (r.name || '').trim();
        const num = (r.number || '').trim();
        const hasName = n !== '' && n.toUpperCase() !== 'BLANK' && n.toUpperCase() !== 'SLEEVE';
        const hasNum = num !== '';
        return hasName || hasNum;
      });

      const hasFrontPlayerNamesOrNumbers = jobRecords.some(r => {
        const n = (r.name || '').trim();
        const num = (r.number || '').trim();
        const hasName = n !== '' && n.toUpperCase() !== 'BLANK' && n.toUpperCase() !== 'SLEEVE' && jobConfig.front.nameConfig.enabled;
        const hasNum = num !== '' && jobConfig.front.numberConfig.enabled;
        return hasName || hasNum;
      });

      const isQuickOrBlankOrder = !!jobMeta.manualMode || !!jobMeta.blankKit || !hasRealPlayerNamesOrNumbers;
      const isIndividualFBChecked = !!jobMeta?.individualExportFB;

      const shouldIndividualExportFront = isIndividualFBChecked || (!isQuickOrBlankOrder && hasFrontPlayerNamesOrNumbers);
      const shouldIndividualExportBack = isIndividualFBChecked || (!isQuickOrBlankOrder && backOverlaysChecked);

      interface RenderAction {
        representativeItem: PlacedItem;
        fileName: string;
        folder: 'Front' | 'Back' | 'Sleeve' | 'A4' | 'Collar' | '';
      }

      const renderActions: RenderAction[] = [];
      const frontSizeMap: Record<string, PlacedItem[]> = {};
      const backSizeMap: Record<string, PlacedItem[]> = {};
      const sleeveSizeMap: Record<string, PlacedItem[]> = {};
      const a4SizeMap: Record<string, PlacedItem[]> = {};
      const collarItems: PlacedItem[] = [];

      items.forEach(item => {
        if (item.panelType === 'front') {
          if (!frontSizeMap[item.size]) frontSizeMap[item.size] = [];
          frontSizeMap[item.size].push(item);
        } else if (item.panelType === 'back') {
          if (!backSizeMap[item.size]) backSizeMap[item.size] = [];
          backSizeMap[item.size].push(item);
        } else if (item.panelType === 'a4-print') {
          if (a4OverlaysChecked) {
            const safeName = (item.playerName || 'BLANK').replace(/[\/\\:*?"<>|]/g, "_").trim();
            const safeNum = (item.playerNum || '').replace(/[\/\\:*?"<>|]/g, "_").trim();
            const suffix = safeNum ? `_${safeNum}` : '';
            renderActions.push({
              representativeItem: item,
              fileName: `${item.size}_${safeName}${suffix}_A4.jpg`,
              folder: 'A4'
            });
          } else {
            if (!a4SizeMap[item.size]) a4SizeMap[item.size] = [];
            a4SizeMap[item.size].push(item);
          }
        } else if (item.panelType.startsWith('sleeve')) {
          const key = `${item.size}-${item.panelType}-${item.sleeveType || ''}`;
          if (!sleeveSizeMap[key]) sleeveSizeMap[key] = [];
          sleeveSizeMap[key].push(item);
        } else if (item.panelType === 'collar') {
          collarItems.push(item);
        } else {
          const safeName = (item.playerName || 'BLANK').replace(/[\/\\:*?"<>|]/g, "_").trim();
          const safeNum = (item.playerNum || '').replace(/[\/\\:*?"<>|]/g, "_").trim();
          const suffix = safeNum ? `_${safeNum}` : '';
          renderActions.push({
            representativeItem: item,
            fileName: `${item.panelType}_${item.size}_${safeName}${suffix}.jpg`,
            folder: ''
          });
        }
      });

      // Group/Format Fronts
      if (shouldIndividualExportFront) {
        let frontSeq = 1;
        Object.keys(frontSizeMap).sort().forEach(size => {
          frontSizeMap[size].forEach((item) => {
            const suffix = item.withoutLogoFront ? ' NL (No Logo).jpg' : ' F.jpg';
            renderActions.push({
              representativeItem: isIndividualFBChecked ? {
                ...item,
                qty: 1
              } : item,
              fileName: `${item.size} ${frontSeq}${suffix}`,
              folder: 'Front'
            });
            frontSeq++;
          });
        });
      } else {
        const normalFronts: Record<string, PlacedItem[]> = {};
        const noLogoFronts: Record<string, PlacedItem[]> = {};
        Object.keys(frontSizeMap).forEach(size => {
          frontSizeMap[size].forEach(it => {
            if (it.withoutLogoFront) {
              if (!noLogoFronts[size]) noLogoFronts[size] = [];
              noLogoFronts[size].push(it);
            } else {
              if (!normalFronts[size]) normalFronts[size] = [];
              normalFronts[size].push(it);
            }
          });
        });

        Object.keys(normalFronts).forEach(size => {
          const list = normalFronts[size];
          renderActions.push({
            representativeItem: {
              ...list[0],
              qty: list.length,
              withoutLogoFront: false
            },
            fileName: `${size} = ${list.length} F.jpg`,
            folder: 'Front'
          });
        });

        Object.keys(noLogoFronts).forEach(size => {
          const list = noLogoFronts[size];
          renderActions.push({
            representativeItem: {
              ...list[0],
              qty: list.length,
              withoutLogoFront: true
            },
            fileName: `${size} = ${list.length} NL (No Logo).jpg`,
            folder: 'Front'
          });
        });
      }

      // Group/Format Backs (Continuous sequence numbers across sizes: 22 1 B, 22 2 B, 28 3 B)
      if (shouldIndividualExportBack) {
        let backSeq = 1;
        Object.keys(backSizeMap).sort().forEach(size => {
          backSizeMap[size].forEach((item) => {
            renderActions.push({
              representativeItem: isIndividualFBChecked ? {
                ...item,
                qty: 1
              } : item,
              fileName: `${item.size} ${backSeq} B.jpg`,
              folder: 'Back'
            });
            backSeq++;
          });
        });
      } else {
        Object.keys(backSizeMap).forEach(size => {
          const list = backSizeMap[size];
          renderActions.push({
            representativeItem: {
              ...list[0],
              qty: list.length
            },
            fileName: `${size} = ${list.length} B.jpg`,
            folder: 'Back'
          });
        });
      }

      // Group A4
      if (!a4OverlaysChecked) {
        Object.keys(a4SizeMap).forEach(size => {
          const list = a4SizeMap[size];
          renderActions.push({
            representativeItem: list[0],
            fileName: `${size} = ${list.length} A4.jpg`,
            folder: 'A4'
          });
        });
      }

      // Group Sleeves
      if (sHas) {
        Object.keys(sleeveSizeMap).forEach(key => {
          const list = sleeveSizeMap[key];
          const rep = list[0];
          const qty = list.length;
          
          let sleeveCode = 'Left Sleeve';
          if (rep.panelType === 'sleeve-left') {
            sleeveCode = rep.sleeveType === 'full' ? 'Full Sleeve Left' : 'Left Sleeve';
          } else if (rep.panelType === 'sleeve-right') {
            sleeveCode = rep.sleeveType === 'full' ? 'Full Sleeve Right' : 'Right Sleeve';
          } else {
            sleeveCode = rep.sleeveType === 'full' ? 'Full Sleeve Merged' : 'Merged Sleeve';
          }

          const fileName = `${rep.size} = ${qty} ${sleeveCode}.jpg`;

          renderActions.push({
            representativeItem: {
              ...rep,
              qty
            },
            fileName,
            folder: 'Sleeve'
          });
        });
      }

      // Collars
      if (cHas && exportCollar && collarItems.length > 0) {
        const youthCollars = collarItems.filter(it => isYouthCollarSize(it.size));
        const adultCollars = collarItems.filter(it => !isYouthCollarSize(it.size));
        const sW = collarSizes?.small?.w ?? 18;
        const sH = collarSizes?.small?.h ?? 4.5;
        const bW = collarSizes?.big?.w ?? 20;
        const bH = collarSizes?.big?.h ?? 4.5;
        const collarFolder = sHas ? 'Sleeve' : 'Collar';

        if (youthCollars.length > 0) {
          const youthQty = youthCollars.length;
          renderActions.push({
            representativeItem: {
              ...youthCollars[0],
              w: sW,
              h: sH,
              qty: youthQty
            },
            fileName: `Small Collars = ${youthQty} pcs (dimention = ${sW} x ${sH}).jpg`,
            folder: collarFolder
          });
        }

        if (adultCollars.length > 0) {
          const adultQty = adultCollars.length;
          renderActions.push({
            representativeItem: {
              ...adultCollars[0],
              w: bW,
              h: bH,
              qty: adultQty
            },
            fileName: `Big Collar = ${adultQty} pcs (dimention = ${bW} x ${bH}).jpg`,
            folder: collarFolder
          });
        }
      }

      const zip = new JSZip();
      const fileExt = exportFormat === 'png' ? '.png' : exportFormat === 'tiff' ? '.tif' : '.jpg';
      const cpuCores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4;
      let lastHeartbeatAt = Date.now();

      for (let i = 0; i < renderActions.length; i++) {
        const action = renderActions[i];
        const outFileName = action.fileName.replace(/\.jpe?g$/i, fileExt);
        const curPct = Math.round(15 + ((i / renderActions.length) * 65));
        setStatus(`Rendering ${action.folder || 'other'} panel: ${outFileName} (${i + 1}/${renderActions.length}) at ${activeDpi} DPI...`, curPct);

        // Give low-spec / low-core CPUs (e.g. i3 4th Gen) breathing room to GC large 300 DPI canvases
        const gcYieldMs = cpuCores <= 4 ? 45 : (renderActions.length > 25 && i % 3 === 0 ? 50 : 12);
        await new Promise(r => setTimeout(r, gcYieldMs));

        if (activeHoldSessionRef.current && Date.now() - lastHeartbeatAt >= 35000) {
          lastHeartbeatAt = Date.now();
          checkpointVerifiedExportSession(activeHoldSessionRef.current).catch(() => {});
        }

        const itemCanvas = await renderPanelGraphic(action.representativeItem, activeDpi, false, jobConfig, jobRecords, jobMeta);
        try {
          if (!itemCanvas || itemCanvas.width <= 0 || itemCanvas.height <= 0) {
            throw new Error(`Browser ran out of graphics memory while rendering "${outFileName}".`);
          }

          let blob = await getCanvasBlobForFormat(itemCanvas, exportFormat, colorProfile, activeDpi);

          if (exportFormat === 'jpg' && blob && blob.size > 0) {
            blob = await injectJPDpi(blob, activeDpi);
          }

          if (!blob || blob.size <= 0) {
            throw new Error(`Panel "${outFileName}" produced an empty file (Chrome memory limit reached).`);
          }

          if (action.folder) {
            zip.folder(action.folder)?.file(outFileName, blob);
          } else {
            zip.file(outFileName, blob);
          }
        } finally {
          if (itemCanvas) {
            itemCanvas.width = 0;
            itemCanvas.height = 0;
          }
        }
      }

      setStatus("Compiling ZIP package...", 82);
      const content = await zip.generateAsync(
        { type: "blob", compression: "DEFLATE", compressionOptions: { level: cpuCores <= 4 ? 2 : 4 } },
        (meta) => {
          setStatus(`Compiling ZIP package (${Math.round(meta.percent)}%)...`, Math.round(82 + (meta.percent * 0.12)));
        }
      );

      if (!content || content.size <= 0) {
        throw new Error("Compiled ZIP archive was empty.");
      }

      const cleanFileJob = (jobName || `${cleanCust}_${cleanOrder}`).replace(/[\/\\:*?"<>|]/g, "_").trim();
      const objUrl = URL.createObjectURL(content);
      const link = document.createElement('a');
      link.href = objUrl;
      link.download = testMode 
        ? `${cleanFileJob}_72DPI_Test_Panels.zip`
        : `${cleanFileJob}_Sublimation_Panels.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => {
        try { URL.revokeObjectURL(objUrl); } catch {}
      }, 15000);

      // Auto-log Print Production Export Billing Entry only after 100% completion
      logPrintProductionExportBillingEntry(billedUnitCount, jobMeta, physicalJerseyCount, jobConfig, jobRecords);

      setStatus("Export complete!", 100);
      await new Promise(r => setTimeout(r, 1200));
      setIsExporting(false);
      setExportProgress("");
      setExportProgressPct(0);
      return true;
    } catch (err: any) {
      console.error("Export process failed:", err);
      setIsExporting(false);
      setExportProgress("");
      setExportProgressPct(0);
      throw err;
    }
  };

  const buildPresetMeta = (preset: DesignPresetItem, index = 0): OrderMetadata => preset.metadata || {
    customerName: preset.name,
    orderNum: `0${index + 1}`,
    whatsapp: '',
    raglanStyle: false,
    halfSleeveMerge: false,
    a4BackPrint: false,
    individualExportFB: false,
    blankKit: false,
    manualMode: false,
    manualGrid: {}
  };

  // Shared 100%-completion gate & automatic refund helper for single-job exports
  const runVerifiedSingleExport = async (
    exportSession: PendingExportHold | null | undefined,
    runPackage: () => Promise<boolean>
  ) => {
    try {
      const completed = await runPackage();
      if (!completed) {
        throw new Error("Export stopped before reaching 100% completion.");
      }

      if (exportSession) {
        await completeVerifiedExportSession(exportSession);
        if (currentUser?.email) {
          deductPromoBalance(currentUser.email, exportSession.amount, exportSession.description).catch(() => {});
        }
      }

      confetti({
        particleCount: 150,
        spread: 80,
        origin: { y: 0.5 }
      });
    } catch (err: any) {
      const errMsg = err?.message || String(err || "Unknown export error");
      if (exportSession) {
        const refundRes = await refundIncompleteExportSession(exportSession, 0, errMsg);
        if (refundRes.success) {
          if (typeof refundRes.newBalance === 'number' && currentUser) {
            onUserChange({ ...currentUser, balance: refundRes.newBalance });
          }
          if (refundRes.refundedAmount > 0) {
            alert(
              `Export stopped before 100% completion:\n${errMsg}\n\n✅ ₹${refundRes.refundedAmount.toFixed(2)} has been refunded immediately to your wallet${typeof refundRes.newBalance === 'number' ? ` (Balance: ₹${refundRes.newBalance.toFixed(2)})` : ''}.`
            );
            return;
          }
        }
        alert(
          `Export stopped before 100% completion:\n${errMsg}\n\nℹ️ ${refundRes.error || 'Reloading this page while signed in will automatically refund your wallet.'}`
        );
        return;
      }
      alert(`Export failed: ${errMsg}`);
    }
  };

  // Shared payment verification & checkout launcher for Studio, Single Preset, and Batch Exports
  const initiatePaidExport = async (
    cost: number,
    executeAction: (exportSession?: PendingExportHold | null) => Promise<void>,
    summary: PaymentSummaryInfo
  ) => {
    let authUser: { id: string; email?: string } | null = null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        authUser = session.user;
      }
    } catch {}

    const isOwnerExempt = Boolean(
      authUser?.email && authUser.email.toLowerCase().trim() === 'fivenest.india@gmail.com'
    );

    if (testMode || cost <= 0 || isOwnerExempt) {
      await executeAction(null);
      return;
    }

    if (!currentUser || !authUser?.id) {
      alert("Authentication Required:\n\nPlease Sign In or Register to export production-ready prints.");
      onOpenLogin();
      return;
    }

    setPaymentCost(cost);
    setPaymentSummary(summary);
    pendingPaymentSummaryRef.current = summary;
    pendingExportActionRef.current = executeAction;
    setPendingExportAction(() => executeAction);

    // Check freshest balance from database
    let freshBalance = currentUser.balance;
    try {
      let userId = (currentUser as any)?.id;
      try {
        const { data: authData } = await supabase.auth.getUser();
        if (authData?.user?.id) userId = authData.user.id;
      } catch {}
      if (userId) {
        const details = await fetchUserWallet(userId);
        if (details && typeof details.balance === 'number') {
          freshBalance = details.balance;
          const updated = { ...currentUser, balance: freshBalance };
          localStorage.setItem('fivenest_active_user', JSON.stringify(updated));
          onUserChange(updated);
        }
      }
    } catch (e) {}

    setUpiPaymentMethod(freshBalance >= cost ? 'wallet' : 'upi');
    setShowPaymentModal(true);
  };

  // Export single Advance Design Preset (always goes through Checkout & token deduction)
  const handleExportSinglePreset = async (preset: DesignPresetItem) => {
    const jobRecords = preset.records || [];
    const jobMeta = buildPresetMeta(preset, 0);
    const billing = getBillingMetrics(jobRecords, jobMeta, preset.config);

    if (billing.exportItems.length === 0) {
      alert(`No printable panels found for "${preset.name}". Please verify that artwork is uploaded.`);
      return;
    }

    const presetCost = Number(calculateCost(jobRecords, jobMeta, preset.config).toFixed(2));
    const descCount = billing.isQuickSizeBilling
      ? `${billing.quickSizeCount} quick sizes (${billing.totalJerseys} jerseys)`
      : `${billing.totalJerseys} jerseys`;
    const freePanelsCount = billing.exportItems.filter(item => item.panelType !== 'back' && item.panelType !== 'a4-print').length;

    const executePresetExport = async (exportSession?: PendingExportHold | null) => {
      await runVerifiedSingleExport(exportSession, () =>
        executeExportJobPackage(preset.config, jobRecords, jobMeta, preset.name)
      );
    };

    await initiatePaidExport(presetCost, executePresetExport, {
      mode: 'preset',
      title: preset.name,
      totalJerseys: billing.totalJerseys,
      quickSizeCount: billing.quickSizeCount,
      billableUnits: billing.billableUnits,
      isQuickSizeBilling: billing.isQuickSizeBilling,
      a4Count: billing.a4Count,
      freePanelsCount,
      descLabel: `Exported preset "${preset.name}" - ${descCount} (${billing.a4Count} A4)`
    });
  };

  // Continuous Multi-Job Batch Auto-Export Handler (charges upfront, settles completed jobs & auto-refunds uncompleted jobs)
  const handleRunContinuousBatchExport = async () => {
    const selectedPresets = advancePresets.filter(p => selectedPresetIds.includes(p.id) && isPresetValid(p));
    if (selectedPresets.length === 0) {
      alert("No presets selected! Please check at least one preset to export.");
      return;
    }

    let totalJerseysAll = 0;
    let totalQuickSizesAll = 0;
    let totalBillableUnitsAll = 0;
    let totalA4All = 0;
    let totalFreePanelsAll = 0;
    let hasQuick = false;
    let hasNonQuick = false;

    for (let i = 0; i < selectedPresets.length; i++) {
      const p = selectedPresets[i];
      const jobMeta = buildPresetMeta(p, i);
      const jobRecords = p.records || [];
      const b = getBillingMetrics(jobRecords, jobMeta, p.config);
      if (b.exportItems.length === 0) {
        alert(`No printable panels found for "${p.name}". Deselect it or check its artwork before running batch export.`);
        return;
      }
      totalJerseysAll += b.totalJerseys;
      totalQuickSizesAll += b.quickSizeCount;
      totalBillableUnitsAll += b.billableUnits;
      totalA4All += b.a4Count;
      totalFreePanelsAll += b.exportItems.filter(item => item.panelType !== 'back' && item.panelType !== 'a4-print').length;
      if (b.isQuickSizeBilling) hasQuick = true;
      else hasNonQuick = true;
    }

    const jobCosts = selectedPresets.map((p, idx) =>
      Number(calculateCost(p.records || [], buildPresetMeta(p, idx), p.config).toFixed(2))
    );
    const totalBatchCost = Number(jobCosts.reduce((acc, c) => acc + c, 0).toFixed(2));

    const executeBatchExport = async (exportSession?: PendingExportHold | null) => {
      setIsBatchExporting(true);
      setShowBatchModal(true);
      setBatchTotalJobs(selectedPresets.length);
      abortBatchRef.current = false;

      let successfulCount = 0;
      let completedAmount = 0;
      let refundMessage = '';
      try {
        for (let i = 0; i < selectedPresets.length; i++) {
          if (abortBatchRef.current) {
            console.warn("Continuous batch export aborted by user.");
            break;
          }

          const preset = selectedPresets[i];
          setBatchCurrentJobIndex(i + 1);
          setBatchCurrentJobName(preset.name);
          setBatchPanelStatus(`Preparing Job ${i + 1} of ${selectedPresets.length}: "${preset.name}"...`);
          setBatchPanelPct(0);

          const jobConfig = preset.config;
          const jobRecords = preset.records || [];
          const jobMeta = buildPresetMeta(preset, i);

          try {
            const ok = await executeExportJobPackage(
              jobConfig,
              jobRecords,
              jobMeta,
              preset.name,
              (status, pct) => {
                setBatchPanelStatus(status);
                setBatchPanelPct(pct);
              }
            );
            if (ok) {
              successfulCount++;
              completedAmount = Number((completedAmount + (jobCosts[i] || 0)).toFixed(2));
              if (exportSession) {
                await checkpointVerifiedExportSession(exportSession, completedAmount);
              }
            }
            if (i < selectedPresets.length - 1 && !abortBatchRef.current) {
              setBatchPanelStatus(`Finished "${preset.name}". Next job starting in 2 seconds...`);
              await new Promise(r => setTimeout(r, 2000));
            }
          } catch (jobErr: any) {
            console.error(`Failed to export preset ${preset.name}:`, jobErr);
            alert(`Error exporting job "${preset.name}": ${jobErr?.message || jobErr}\n\nContinuing with remaining jobs (failed job will be refunded)...`);
          }
        }

        if (successfulCount > 0) {
          confetti({ particleCount: 180, spread: 90, origin: { y: 0.5 } });
        }

        if (exportSession) {
          if (successfulCount === selectedPresets.length) {
            await completeVerifiedExportSession(exportSession);
            if (currentUser?.email) {
              deductPromoBalance(currentUser.email, exportSession.amount, exportSession.description).catch(() => {});
            }
          } else {
            const reason = abortBatchRef.current
              ? `Batch aborted after ${successfulCount}/${selectedPresets.length} jobs`
              : `${selectedPresets.length - successfulCount} of ${selectedPresets.length} batch jobs did not complete 100%`;
            const refundRes = await refundIncompleteExportSession(exportSession, completedAmount, reason);
            if (refundRes.success && refundRes.refundedAmount > 0) {
              if (typeof refundRes.newBalance === 'number' && currentUser) {
                onUserChange({ ...currentUser, balance: refundRes.newBalance });
              }
              refundMessage = `\n\n✅ ₹${refundRes.refundedAmount.toFixed(2)} for uncompleted jobs has been refunded immediately to your wallet${completedAmount > 0 ? ` (₹${completedAmount.toFixed(2)} charged for ${successfulCount} completed jobs)` : ''}.`;
            }
            if (completedAmount > 0 && currentUser?.email) {
              deductPromoBalance(currentUser.email, completedAmount, `${exportSession.description} (${successfulCount} completed)`).catch(() => {});
            }
          }
        }
      } finally {
        setIsBatchExporting(false);
        setShowBatchModal(false);
        alert(
          `🎉 Continuous Batch Export Complete!\n\nSuccessfully exported ${successfulCount} of ${selectedPresets.length} selected jobs.${refundMessage}`
        );
      }
    };

    const jobNamesPreview = selectedPresets.map(p => p.name).slice(0, 3).join(', ') + (selectedPresets.length > 3 ? ` +${selectedPresets.length - 3} more` : '');
    await initiatePaidExport(totalBatchCost, executeBatchExport, {
      mode: 'batch',
      title: `${selectedPresets.length} Batch Jobs (${jobNamesPreview})`,
      batchJobCount: selectedPresets.length,
      totalJerseys: totalJerseysAll,
      quickSizeCount: totalQuickSizesAll,
      billableUnits: totalBillableUnitsAll,
      isQuickSizeBilling: hasQuick && !hasNonQuick,
      hasMixedModes: hasQuick && hasNonQuick,
      a4Count: totalA4All,
      freePanelsCount: totalFreePanelsAll,
      descLabel: `Batch exported ${selectedPresets.length} jobs (${totalJerseysAll} jerseys, ${totalA4All} A4)`
    });
  };

  // Compile individual panels ZIP package (Front, Back, Sleeve, Collar, A4)
  const handleExportPDF = async (_overrideNesting?: boolean | unknown) => {
    if (!anyArtworkUploaded) {
      alert("Artwork file is not detected!\n\nNo uploaded artwork was found in Step 1: Artwork. Please upload an artwork file for at least one panel (Front, Back, or Sleeves) before exporting.");
      return;
    }

    const billing = getBillingMetrics();
    const totalPieces = billing.exportItems.length;
    if (totalPieces === 0) {
      alert("Artwork file is not detected!\n\nNo printable panels found. Please upload an artwork file in Step 1: Artwork before exporting.");
      return;
    }

    const calculatedCost = Number(calculateCost().toFixed(2));
    const cleanCust = metadata.customerName.replace(/[\/\\:*?"<>|]/g, "_").trim() || "Unknown";
    const cleanOrder = metadata.orderNum.replace(/[\/\\:*?"<>|]/g, "_").trim() || "01";
    const jobExportName = `${cleanCust}_${cleanOrder}`;

    const executeExport = async (exportSession?: PendingExportHold | null) => {
      await runVerifiedSingleExport(exportSession, () =>
        executeExportJobPackage(designConfig, records, metadata, jobExportName)
      );
    };

    const descCount = billing.isQuickSizeBilling
      ? `${billing.quickSizeCount} quick sizes (${billing.totalJerseys} jerseys)`
      : `${billing.totalJerseys} jerseys`;
    const freePanelsCount = billing.exportItems.filter(item => item.panelType !== 'back' && item.panelType !== 'a4-print').length;

    await initiatePaidExport(calculatedCost, executeExport, {
      mode: 'studio',
      totalJerseys: billing.totalJerseys,
      quickSizeCount: billing.quickSizeCount,
      billableUnits: billing.billableUnits,
      isQuickSizeBilling: billing.isQuickSizeBilling,
      a4Count: billing.a4Count,
      freePanelsCount,
      descLabel: `Exported ${descCount} (${billing.a4Count} A4)`
    });
  };

  useImperativeHandle(ref, () => ({
    exportRollPDF: () => handleExportPDF(false),
    exportPanelsZip: () => handleExportPDF(false),
    calculateCost,
    executePaymentWithWallet,
    executePaymentWithUPI,
    isExporting,
    exportProgress,
    exportProgressPct
  }), [
    enableNesting,
    nestingSheets,
    records,
    metadata,
    designConfig,
    currentUser,
    testMode,
    dpi,
    exportFormat,
    colorProfile,
    includeWatermarkLogo,
    isExporting,
    exportProgress,
    exportProgressPct
  ]);

  return (
    <div className="nesting-view fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '20px', paddingBottom: '30px' }}>
      
      {/* ── Unified Production & Export Control Bar (Merged Header, Sublimation Options, Specs & Export CTA) ── */}
      <div 
        className="glass-card" 
        style={{ 
          padding: '18px 22px', 
          display: 'flex', 
          flexDirection: 'column', 
          gap: '14px',
          borderRadius: '16px',
          border: '1.5px solid #E8E4DE',
          background: '#FFFFFF',
          boxShadow: '0 2px 10px rgba(0,0,0,0.03)'
        }}
      >
        {/* Top Row: Engine Title + Wallet Balance + Primary Export CTA */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
          
          {/* Left: Engine Info & Live Counts */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: '#FFF0EB', border: '1px solid #FCD7C8', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 6px rgba(228,87,46,0.15)', flexShrink: 0 }}>
              <Sliders size={20} style={{ color: '#E4572E' }} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: '900', letterSpacing: '-0.02em', color: '#111827' }}>
                  Production &amp; Export Engine
                </h2>
                <span style={{ fontSize: '10px', fontWeight: '800', background: '#ECFDF5', color: '#059669', padding: '2px 8px', borderRadius: '6px', border: '1px solid #A7F3D0' }}>
                  Standard Production Format
                </span>
              </div>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#6B7280', fontWeight: '500' }}>
                {records.reduce((acc, r) => acc + r.qty, 0)} Total Garments in Job • {!anyArtworkUploaded ? '0 Panels' : `${getItemsToExport().length} Panels Ready for ZIP Export`}
              </p>
            </div>
          </div>

          {/* Right: Wallet Balance + Big Export CTA Button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            
            {/* Wallet Balance Pill */}
            <div 
              onClick={onOpenLogin}
              style={{ 
                display: 'inline-flex', 
                alignItems: 'center', 
                gap: '8px', 
                padding: '6px 14px', 
                borderRadius: '9999px', 
                background: '#FAF8F5', 
                border: '1px solid #E8E4DE', 
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
              title="Click to manage wallet / recharge"
            >
              <div style={{ width: '24px', height: '24px', borderRadius: '50%', background: '#FFF0EB', border: '1px solid #FCD7C8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Coins size={13} style={{ color: '#E4572E' }} />
              </div>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: '9px', fontWeight: '700', color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.04em', lineHeight: 1 }}>Wallet</div>
                <div style={{ fontSize: '13px', fontWeight: '900', color: (currentUser?.balance || 0) > 0 ? '#15803D' : '#D97706' }}>
                  ₹{(currentUser?.balance || 0).toFixed(2)}
                </div>
              </div>
              <span style={{ fontSize: '10px', fontWeight: '800', background: '#E4572E', color: '#FFFFFF', padding: '2px 8px', borderRadius: '10px' }}>
                + Add
              </span>
            </div>

            {/* Main Export Action Button (or progress bar when exporting) */}
            {isExporting ? (
              <div style={{ minWidth: '220px', padding: '4px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ fontSize: '11px', fontWeight: '800', color: '#E4572E' }}>
                    ⚙ Rendering panels…
                  </span>
                  <span style={{ fontSize: '11px', fontWeight: '800', color: '#E4572E', fontVariantNumeric: 'tabular-nums' }}>
                    {exportProgressPct}%
                  </span>
                </div>
                <div style={{ height: '7px', borderRadius: '4px', background: '#F3F4F6', border: '1px solid #E8E4DE', overflow: 'hidden', position: 'relative' }}>
                  <div style={{
                    height: '100%',
                    borderRadius: '4px',
                    background: 'linear-gradient(90deg, #E4572E, #EA580C)',
                    width: `${exportProgressPct}%`,
                    transition: 'width 0.3s ease',
                    minWidth: exportProgressPct > 0 ? '6px' : '0'
                  }}/>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const metrics = getBillingMetrics();
                      const sizeQuantities: Record<string, { half: number; full: number }> = {};
                      if (metadata.manualMode && metadata.manualGrid) {
                        Object.entries(metadata.manualGrid).forEach(([sz, counts]) => {
                          const half = (Number(counts?.fb) || 0) + (Number(counts?.half) || 0);
                          const full = Number(counts?.full) || 0;
                          if (half > 0 || full > 0) sizeQuantities[sz] = { half, full };
                        });
                      } else {
                        records.forEach((r) => {
                          const sz = String(r.size || 'L').trim();
                          if (!sizeQuantities[sz]) sizeQuantities[sz] = { half: 0, full: 0 };
                          if (r.sleeve === 'full') sizeQuantities[sz].full += Number(r.qty) || 1;
                          else sizeQuantities[sz].half += Number(r.qty) || 1;
                        });
                      }
                      const totalFromSizes = Object.values(sizeQuantities).reduce((s, v) => s + v.half + v.full, 0);
                      const sheetInches = nestingSheets.length > 0
                        ? nestingSheets.reduce((sum, sh: any) => sum + (Number(sh?.usedHeight) || Number(sh?.height) || 0), 0)
                        : metrics.exportItems.reduce((area, it) => area + ((Number(it.w) || 15) * (Number(it.h) || 21)), 0) / 58 * 1.06;
                      const estLinearMeters = Number((sheetInches * 0.0254).toFixed(2));
                      const prefill = {
                        customerName: (metadata.customerName || '').trim(),
                        orderNum: (metadata.orderNum || '').trim(),
                        whatsapp: (metadata.whatsapp || '').trim(),
                        fileName: (metadata.fileName || '').trim(),
                        totalJerseys: metrics.totalJerseys || totalFromSizes || 0,
                        linearMeters: estLinearMeters > 0 ? estLinearMeters : undefined,
                        rollWidthIn: 60,
                        sizeQuantities,
                        artworkSummary: [
                          frontHasArtwork ? 'Front' : '',
                          backHasArtwork ? 'Back' : '',
                          sleeveHasArtwork ? 'Sleeves' : '',
                          collarHasArtwork ? 'Collar' : '',
                        ].filter(Boolean).join(' + ') || 'Full Sublimation',
                        createdAt: new Date().toISOString(),
                      };
                      localStorage.setItem('fn_portal_prefill_job', JSON.stringify(prefill));
                      window.location.href = '/orders?fromStudio=1';
                    } catch (err) {
                      console.error('Failed to send job to Order Portal:', err);
                    }
                  }}
                  style={{
                    padding: '10px 14px',
                    fontSize: '12px',
                    fontWeight: '800',
                    borderRadius: '10px',
                    border: '1px solid #DDD9D2',
                    background: '#FFFFFF',
                    color: '#171717',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                    whiteSpace: 'nowrap'
                  }}
                  title="Send this Studio job & roster sizes directly to Order Portal to create an order or printing invoice"
                >
                  <Package size={14} style={{ color: '#2563EB' }} />
                  <span>Send to Order Portal</span>
                </button>
                <button 
                  type="button"
                  className="btn"
                  onClick={() => handleExportPDF()} 
                  style={{ 
                    padding: '11px 22px', 
                    fontSize: '13px', 
                    fontWeight: '900', 
                    letterSpacing: '0.03em',
                    borderRadius: '10px',
                    border: !anyArtworkUploaded ? '1px solid #FCA5A5' : 'none',
                    background: !anyArtworkUploaded
                      ? '#FEF2F2'
                      : (getItemsToExport().length > 0 
                          ? 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)' 
                          : '#F3F4F6'),
                    color: !anyArtworkUploaded
                      ? '#DC2626'
                      : (getItemsToExport().length > 0 ? '#FFFFFF' : '#9CA3AF'),
                    boxShadow: anyArtworkUploaded && getItemsToExport().length > 0 
                      ? '0 4px 14px rgba(228, 87, 46, 0.35)' 
                      : 'none',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    transition: 'all 0.2s ease',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {!anyArtworkUploaded ? (
                    <>
                      <AlertTriangle size={16} color="#DC2626" /> 
                      <span>Artwork Missing (Upload in Step 1)</span>
                    </>
                  ) : (
                    <>
                      <Download size={16} style={{ color: '#FFFFFF' }} /> 
                      <span>Export Production ZIP ({getItemsToExport().length} Panels)</span>
                    </>
                  )}
                </button>
              </div>
            )}

          </div>
        </div>

        {/* Middle Spec Bar: Resolution, Format, Color Profile, Woven Label, and Detected Artwork */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'space-between', 
          gap: '12px', 
          flexWrap: 'wrap',
          background: '#FAF8F5',
          border: '1px solid #E8E4DE',
          borderRadius: '10px',
          padding: '8px 14px'
        }}>
          {/* Quick Selectors */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Specs:
            </span>

            {/* DPI */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <label style={{ fontSize: '10px', color: '#6B7280', fontWeight: '700' }}>DPI:</label>
              <select
                value={dpi}
                onChange={(e) => {
                  const d = parseInt(e.target.value);
                  setDpi(d);
                  localStorage.setItem('fivenest_pref_dpi', JSON.stringify(d));
                }}
                style={{ padding: '3px 7px', fontSize: '11px', fontWeight: '800', borderRadius: '5px', background: '#FFFFFF', border: '1px solid #D1D5DB', color: '#E4572E' }}
              >
                <option value="72">72 DPI</option>
                <option value="100">100 DPI</option>
                <option value="150">150 DPI</option>
                <option value="300">300 DPI ★</option>
              </select>
            </div>

            {/* Format */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <label style={{ fontSize: '10px', color: '#6B7280', fontWeight: '700' }}>Format:</label>
              <select
                value={exportFormat}
                onChange={(e) => {
                  const f = e.target.value as ExportFormat;
                  setExportFormat(f);
                  localStorage.setItem('fivenest_pref_export_format', f);
                }}
                style={{ padding: '3px 7px', fontSize: '11px', fontWeight: '800', borderRadius: '5px', background: '#FFFFFF', border: '1px solid #D1D5DB', color: '#111827' }}
              >
                <option value="jpg">JPG (Default ★)</option>
                <option value="png">PNG (Lossless)</option>
                <option value="tiff">TIFF (Pro)</option>
              </select>
            </div>

            {/* Color Mode */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <label style={{ fontSize: '10px', color: '#6B7280', fontWeight: '700' }}>Color:</label>
              <select
                value={colorProfile}
                onChange={(e) => {
                  const p = e.target.value as ColorProfile;
                  setColorProfile(p);
                  localStorage.setItem('fivenest_pref_color_profile', p);
                }}
                style={{ padding: '3px 7px', fontSize: '11px', fontWeight: '800', borderRadius: '5px', background: '#FFFFFF', border: '1px solid #D1D5DB', color: '#111827' }}
              >
                <option value="rgb">RGB (Default ★)</option>
                <option value="cmyk">CMYK</option>
              </select>
            </div>

            {/* Woven Label Quick Toggle */}
            <div 
              onClick={() => {
                const val = !includeWatermarkLogo;
                setIncludeWatermarkLogo(val);
                localStorage.setItem('fivenest_pref_logo_watermark', JSON.stringify(val));
              }}
              style={{ 
                display: 'inline-flex', 
                alignItems: 'center', 
                gap: '5px', 
                padding: '3px 8px', 
                borderRadius: '6px', 
                background: includeWatermarkLogo ? '#DCFCE7' : '#FEF3C7', 
                border: includeWatermarkLogo ? '1px solid #86EFAC' : '1px solid #FCD34D',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: '800',
                color: includeWatermarkLogo ? '#15803D' : '#D97706',
                transition: 'all 0.15s ease'
              }}
              title="Click to toggle woven label rate"
            >
              <span>{includeWatermarkLogo ? '🏷️ Tag: ON (₹3/pc)' : '🚫 Tag: OFF (₹5/pc)'}</span>
            </div>
          </div>

          {/* Detected Artwork Chips */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '10px', fontWeight: '700', color: '#6B7280' }}>Artwork:</span>
            <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '4px', background: frontHasArtwork ? '#DCFCE7' : '#F3F4F6', color: frontHasArtwork ? '#15803D' : '#9CA3AF', border: frontHasArtwork ? '1px solid #86EFAC' : '1px solid #E5E7EB' }}>
              Front {frontHasArtwork ? '✓' : '—'}
            </span>
            <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '4px', background: backHasArtwork ? '#DCFCE7' : '#F3F4F6', color: backHasArtwork ? '#15803D' : '#9CA3AF', border: backHasArtwork ? '1px solid #86EFAC' : '1px solid #E5E7EB' }}>
              Back {backHasArtwork ? '✓' : '—'}
            </span>
            <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '4px', background: sleeveHasArtwork ? '#DCFCE7' : '#F3F4F6', color: sleeveHasArtwork ? '#15803D' : '#9CA3AF', border: sleeveHasArtwork ? '1px solid #86EFAC' : '1px solid #E5E7EB' }}>
              Sleeves {sleeveHasArtwork ? '✓' : '—'}
            </span>
            <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '4px', background: (collarHasArtwork && exportCollar) ? '#DCFCE7' : '#F3F4F6', color: (collarHasArtwork && exportCollar) ? '#15803D' : '#9CA3AF', border: (collarHasArtwork && exportCollar) ? '1px solid #86EFAC' : '1px solid #E5E7EB' }}>
              Collar {(collarHasArtwork && exportCollar) ? '✓' : '—'}
            </span>
          </div>

        </div>

        {/* Sublimation Production Options Horizontal Bar (Space-Minimized) */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          flexWrap: 'wrap', 
          gap: '8px', 
          paddingTop: '6px'
        }}>
          <span style={{ fontSize: '11px', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center', gap: '5px', marginRight: '2px' }}>
            <Zap size={13} style={{ color: '#E4572E' }} /> Sublimation:
          </span>

          {/* 1. Half-Sleeve Merge */}
          <button
            type="button"
            onClick={() => toggleSublimationOption('halfSleeveMerge')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 11px',
              borderRadius: '7px',
              border: metadata.halfSleeveMerge ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
              background: metadata.halfSleeveMerge ? '#FFF5F2' : '#FFFFFF',
              color: metadata.halfSleeveMerge ? '#E4572E' : '#374151',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: '700',
              transition: 'all 0.15s ease',
              boxShadow: metadata.halfSleeveMerge ? '0 1px 3px rgba(228,87,46,0.15)' : 'none'
            }}
            title="Merge L+R sleeves into 1 file piece (removes Left/Right tag)"
          >
            {metadata.halfSleeveMerge ? (
              <CheckSquare size={14} style={{ color: '#E4572E', flexShrink: 0 }} />
            ) : (
              <Square size={14} style={{ color: '#9CA3AF', flexShrink: 0 }} />
            )}
            <span>Half-Sleeve Merge</span>
          </button>

          {/* 2. Blank Kit */}
          <button
            type="button"
            onClick={() => toggleSublimationOption('blankKit')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 11px',
              borderRadius: '7px',
              border: metadata.blankKit ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
              background: metadata.blankKit ? '#FFF5F2' : '#FFFFFF',
              color: metadata.blankKit ? '#E4572E' : '#374151',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: '700',
              transition: 'all 0.15s ease',
              boxShadow: metadata.blankKit ? '0 1px 3px rgba(228,87,46,0.15)' : 'none'
            }}
            title="Plain jerseys • Hides names &amp; numbers on all prints"
          >
            {metadata.blankKit ? (
              <CheckSquare size={14} style={{ color: '#E4572E', flexShrink: 0 }} />
            ) : (
              <Square size={14} style={{ color: '#9CA3AF', flexShrink: 0 }} />
            )}
            <span>Blank Kit</span>
          </button>

          {/* 3. A4 Print (10×11") */}
          <button
            type="button"
            onClick={() => toggleSublimationOption('a4BackPrint')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 11px',
              borderRadius: '7px',
              border: metadata.a4BackPrint ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
              background: metadata.a4BackPrint ? '#FFF5F2' : '#FFFFFF',
              color: metadata.a4BackPrint ? '#E4572E' : '#374151',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: '700',
              transition: 'all 0.15s ease',
              boxShadow: metadata.a4BackPrint ? '0 1px 3px rgba(228,87,46,0.15)' : 'none'
            }}
            title="Exports standalone A4 graphics folder for chest/print"
          >
            {metadata.a4BackPrint ? (
              <CheckSquare size={14} style={{ color: '#E4572E', flexShrink: 0 }} />
            ) : (
              <Square size={14} style={{ color: '#9CA3AF', flexShrink: 0 }} />
            )}
            <span>A4 Print (10×11")</span>
          </button>

          {/* 4. Raglan Style */}
          <button
            type="button"
            onClick={() => toggleSublimationOption('raglanStyle')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 11px',
              borderRadius: '7px',
              border: metadata.raglanStyle ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
              background: metadata.raglanStyle ? '#FFF5F2' : '#FFFFFF',
              color: metadata.raglanStyle ? '#E4572E' : '#374151',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: '700',
              transition: 'all 0.15s ease',
              boxShadow: metadata.raglanStyle ? '0 1px 3px rgba(228,87,46,0.15)' : 'none'
            }}
            title="Applies raglan sleeve shoulder pattern dimensions"
          >
            {metadata.raglanStyle ? (
              <CheckSquare size={14} style={{ color: '#E4572E', flexShrink: 0 }} />
            ) : (
              <Square size={14} style={{ color: '#9CA3AF', flexShrink: 0 }} />
            )}
            <span>Raglan Style</span>
          </button>

          {/* 5. Individual Export F&B */}
          <button
            type="button"
            onClick={() => toggleSublimationOption('individualExportFB')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '5px 11px',
              borderRadius: '7px',
              border: metadata.individualExportFB ? '1.5px solid #E4572E' : '1px solid #D1D5DB',
              background: metadata.individualExportFB ? '#FFF5F2' : '#FFFFFF',
              color: metadata.individualExportFB ? '#E4572E' : '#374151',
              cursor: 'pointer',
              fontSize: '11.5px',
              fontWeight: '700',
              transition: 'all 0.15s ease',
              boxShadow: metadata.individualExportFB ? '0 1px 3px rgba(228,87,46,0.15)' : 'none'
            }}
            title="Separate 1-pc file for each Front &amp; Back (CSV/Player mode charges by jersey qty; Quick Size mode charges by number of sizes)"
          >
            {metadata.individualExportFB ? (
              <CheckSquare size={14} style={{ color: '#E4572E', flexShrink: 0 }} />
            ) : (
              <Square size={14} style={{ color: '#9CA3AF', flexShrink: 0 }} />
            )}
            <span>Individual Export F&amp;B</span>
          </button>
        </div>

      </div>

      {/* ── Advance Design Preset & Batch Auto-Export Engine ── */}
      <div 
        style={{ 
          background: '#FFFFFF', 
          border: '1.5px solid #FCD7C8', 
          borderRadius: '14px', 
          padding: isPresetsMinimized ? '12px 18px' : '16px 20px', 
          boxShadow: '0 2px 8px rgba(228,87,46,0.06)',
          display: 'flex',
          flexDirection: 'column',
          gap: isPresetsMinimized ? '0' : '14px',
          transition: 'all 0.2s ease'
        }}
      >
        {/* Header Row: Title + Online Storage Capacity + Action Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ width: '28px', height: '28px', borderRadius: '8px', background: '#FFF0EB', border: '1px solid #FCD7C8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Sparkles size={16} style={{ color: '#E4572E' }} />
              </div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '900', color: '#111827', letterSpacing: '-0.01em' }}>
                Advance Design Presets
              </h3>
            </div>

            {/* Storage Quota Badge: 3 to 10 Presets, Valid for 3 Days */}
            <div 
              style={{ 
                display: 'inline-flex', 
                alignItems: 'center', 
                gap: '6px', 
                padding: '4px 10px', 
                borderRadius: '9999px', 
                background: advancePresets.length >= MAX_CLOUD_PRESETS ? '#FEF2F2' : '#EFF6FF', 
                border: advancePresets.length >= MAX_CLOUD_PRESETS ? '1px solid #FECACA' : '1px solid #BFDBFE',
                fontSize: '11px',
                fontWeight: '700',
                color: advancePresets.length >= MAX_CLOUD_PRESETS ? '#DC2626' : '#1D4ED8'
              }}
              title="Cloud & IndexedDB storage limit: Up to 10 presets, each valid for 3 days from creation"
            >
              <Clock size={12} />
              <span>Storage: <strong>{advancePresets.length} / {MAX_CLOUD_PRESETS}</strong> Presets (Valid for 3 Days)</span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                const defaultName = `${metadata.customerName || 'Job'} - Order #${metadata.orderNum || '01'}`.trim();
                setNewPresetNameInput(defaultName);
                setShowSavePresetModal(true);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                color: '#FFFFFF',
                border: 'none',
                fontSize: '12px',
                fontWeight: '800',
                cursor: 'pointer',
                boxShadow: '0 2px 6px rgba(228,87,46,0.3)',
                transition: 'all 0.15s ease'
              }}
            >
              <Save size={14} />
              <span>Save Current Job as Advance Preset</span>
            </button>

            <button
              type="button"
              onClick={() => loadAdvancePresets()}
              disabled={loadingPresets}
              title="Refresh presets from storage"
              style={{
                padding: '7px 10px',
                borderRadius: '8px',
                background: '#FAF8F5',
                border: '1px solid #E8E4DE',
                color: '#6B7280',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <RefreshCw size={14} className={loadingPresets ? 'animate-spin' : ''} />
            </button>

            {/* Minimize / Expand Toggle Button */}
            <button
              type="button"
              onClick={() => setIsPresetsMinimized(!isPresetsMinimized)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                background: isPresetsMinimized ? '#FFF5F2' : '#F3F4F6',
                border: isPresetsMinimized ? '1.5px solid #FCD7C8' : '1px solid #D1D5DB',
                color: isPresetsMinimized ? '#E4572E' : '#374151',
                fontSize: '12px',
                fontWeight: '800',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
              title={isPresetsMinimized ? "Open multi-job batch export presets" : "Minimize presets"}
            >
              {isPresetsMinimized ? (
                <>
                  <Layers size={14} />
                  <span>Open Multi-Job Batch Export ▾</span>
                </>
              ) : (
                <>
                  <span>Minimize ▴</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Multi-Select & Preset Cards (Hidden when Minimized) */}
        {!isPresetsMinimized && (
          <>

        {/* Multi-Select Continuous Batch Auto-Export Action Bar */}
        {advancePresets.length > 0 && (
          <div 
            style={{ 
              display: 'flex', 
              alignItems: 'center', 
              justifyContent: 'space-between', 
              flexWrap: 'wrap', 
              gap: '10px', 
              padding: '10px 14px', 
              borderRadius: '10px', 
              background: selectedPresetIds.length > 0 ? '#FFF7ED' : '#FAF8F5', 
              border: selectedPresetIds.length > 0 ? '1.5px solid #FDBA74' : '1px solid #E8E4DE',
              transition: 'all 0.15s ease'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <button
                type="button"
                onClick={handleSelectAllPresets}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: '700',
                  color: '#374151',
                  padding: 0
                }}
              >
                {selectedPresetIds.length === advancePresets.length ? (
                  <CheckSquare size={16} style={{ color: '#E4572E' }} />
                ) : (
                  <Square size={16} style={{ color: '#9CA3AF' }} />
                )}
                <span>Select All ({selectedPresetIds.length}/{advancePresets.length})</span>
              </button>

              {selectedPresetIds.length > 0 && (
                <span style={{ fontSize: '12px', fontWeight: '600', color: '#C2410C' }}>
                  • {selectedPresetIds.length} preset{selectedPresetIds.length > 1 ? 's' : ''} queued for batch export
                </span>
              )}
            </div>

            {selectedPresetIds.length > 0 && (
              <button
                type="button"
                onClick={handleRunContinuousBatchExport}
                disabled={isBatchExporting}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '9px 18px',
                  borderRadius: '8px',
                  background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: '800',
                  cursor: 'pointer',
                  boxShadow: '0 3px 8px rgba(5,150,105,0.3)',
                  transition: 'all 0.15s ease'
                }}
              >
                <Zap size={15} />
                <span>Run Continuous Batch Export ({selectedPresetIds.length} Jobs) ▶</span>
              </button>
            )}
          </div>
        )}

        {/* Preset Cards List */}
        {advancePresets.length === 0 ? (
          <div 
            style={{ 
              padding: '24px 16px', 
              borderRadius: '10px', 
              background: '#FAF8F5', 
              border: '1px dashed #D1D5DB', 
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <FolderCheck size={26} style={{ color: '#9CA3AF' }} />
            <div style={{ fontSize: '13px', fontWeight: '700', color: '#374151' }}>
              No Advance Presets Saved Yet
            </div>
            <div style={{ fontSize: '11px', color: '#6B7280', maxWidth: '520px', lineHeight: 1.5 }}>
              Click <strong>"Save Current Job as Advance Preset"</strong> above to store this complete job (artwork configs across all panels, CSV roster records, and order details) into online storage (up to 10 jobs, valid for 3 days). You can then select multiple presets and run continuous auto-exports in one click!
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '12px' }}>
            {advancePresets.map((preset) => {
              const isSelected = selectedPresetIds.includes(preset.id);
              const isEditing = editingPresetId === preset.id;
              const remainingTime = formatTimeRemaining(preset.expiresAt || '');
              const totalGarments = preset.totalGarments 
                || (preset.records ? preset.records.reduce((acc, r) => acc + (Number(r.qty) || 1), 0) : 0);

              return (
                <div
                  key={preset.id}
                  style={{
                    background: isSelected ? '#FFFBF8' : '#FAF8F5',
                    border: isSelected ? '1.5px solid #E4572E' : '1px solid #E8E4DE',
                    borderRadius: '10px',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    boxShadow: isSelected ? '0 2px 8px rgba(228,87,46,0.12)' : '0 1px 2px rgba(0,0,0,0.02)',
                    transition: 'all 0.15s ease'
                  }}
                >
                  {/* Card Header: Checkbox + Job Name + Edit button */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                      <div 
                        onClick={() => handleToggleSelectPreset(preset.id)}
                        style={{ cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                      >
                        {isSelected ? (
                          <CheckSquare size={17} style={{ color: '#E4572E' }} />
                        ) : (
                          <Square size={17} style={{ color: '#9CA3AF' }} />
                        )}
                      </div>

                      {isEditing ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: 1 }}>
                          <input
                            type="text"
                            value={editingPresetName}
                            onChange={(e) => setEditingPresetName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenamePreset(preset.id);
                              if (e.key === 'Escape') setEditingPresetId(null);
                            }}
                            autoFocus
                            style={{
                              flex: 1,
                              padding: '3px 6px',
                              borderRadius: '4px',
                              border: '1px solid #E4572E',
                              fontSize: '12px',
                              fontWeight: '700',
                              outline: 'none'
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => handleRenamePreset(preset.id)}
                            style={{ padding: '3px', background: '#10B981', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                            title="Save name"
                          >
                            <Check size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPresetId(null)}
                            style={{ padding: '3px', background: '#EF4444', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                            title="Cancel"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <div 
                          style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                          onClick={() => handleToggleSelectPreset(preset.id)}
                          title="Click checkbox to select for continuous batch export"
                        >
                          <div style={{ fontSize: '13px', fontWeight: '800', color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {preset.name}
                          </div>
                          {preset.customerName && (
                            <div style={{ fontSize: '10px', color: '#6B7280', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              Client: {preset.customerName}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPresetId(preset.id);
                          setEditingPresetName(preset.name);
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: '4px',
                          cursor: 'pointer',
                          color: '#6B7280',
                          borderRadius: '4px'
                        }}
                        title="Edit Job Name"
                      >
                        <Edit2 size={13} />
                      </button>
                    )}
                  </div>

                  {/* Card Metadata Badges */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '10px', fontWeight: '700', color: '#111827', background: '#F0ECE6', padding: '2px 6px', borderRadius: '4px' }}>
                      🎽 {totalGarments} Jerseys
                    </span>
                    <span style={{ fontSize: '10px', fontWeight: '600', color: '#6B7280', background: '#F0ECE6', padding: '2px 6px', borderRadius: '4px' }}>
                      📋 {preset.records?.length || 0} Roster Rows
                    </span>
                    <span 
                      style={{ 
                        fontSize: '10px', 
                        fontWeight: '700', 
                        color: '#B45309', 
                        background: '#FEF3C7', 
                        padding: '2px 6px', 
                        borderRadius: '4px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px'
                      }}
                      title="Preset expires and automatically removes 3 days after creation"
                    >
                      <Clock size={10} />
                      {remainingTime}
                    </span>
                  </div>

                  {/* Card Action Buttons: Load into Studio, Export Solo, Delete */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', borderTop: '1px solid #E8E4DE', paddingTop: '8px' }}>
                    <button
                      type="button"
                      onClick={() => handleLoadPresetIntoStudio(preset)}
                      style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        background: '#FFFFFF',
                        border: '1px solid #D1D5DB',
                        color: '#374151',
                        fontSize: '11px',
                        fontWeight: '700',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                      title="Load design, CSV roster, and metadata into active Studio workspace"
                    >
                      <FolderCheck size={12} />
                      <span>Load into Studio</span>
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => handleExportSinglePreset(preset)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '6px',
                          background: '#E4572E',
                          color: '#FFFFFF',
                          border: 'none',
                          fontSize: '11px',
                          fontWeight: '800',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                        title="Export this preset with standard token checkout"
                      >
                        <Download size={12} />
                        <span>Export</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeletePreset(preset.id, preset.name)}
                        style={{
                          padding: '4px 6px',
                          borderRadius: '6px',
                          background: '#FFFFFF',
                          border: '1px solid #FECACA',
                          color: '#DC2626',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                        title="Delete Preset"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
          </>
        )}
      </div>

      {/* Main View Canvas / Roster Area or Missing Artwork Banner */}
      {!anyArtworkUploaded ? (
        <div style={{
          width: '100%',
          background: '#FFFFFF',
          border: '2px dashed #FECACA',
          borderRadius: '14px',
          padding: '44px 24px',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '14px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.02)'
        }}>
          <div style={{
            width: '56px',
            height: '56px',
            borderRadius: '50%',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#DC2626'
          }}>
            <AlertTriangle size={28} color="#DC2626" />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#111827' }}>
              Artwork File Not Detected
            </h3>
            <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#6B7280', maxWidth: '480px', lineHeight: '1.5' }}>
              No artwork file was found in <strong>Step 1: Artwork</strong>. Production export requires an uploaded design file for at least one panel (Front, Back, or Sleeves).
            </p>
          </div>
          {onGoToArtwork && (
            <button
              type="button"
              onClick={onGoToArtwork}
              style={{
                marginTop: '4px',
                padding: '10px 22px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                color: '#FFFFFF',
                border: 'none',
                fontWeight: '800',
                fontSize: '13px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 4px 12px rgba(228, 87, 46, 0.25)'
              }}
            >
              <Palette size={16} color="#FFFFFF" />
              Go to Step 1: Upload Artwork
            </button>
          )}
        </div>
      ) : (
        (!enableNesting || (enableNesting && nestingSheets.length > 0)) && (
          <div style={{ width: '100%' }}>
            <div style={{ background: '#FFFFFF', border: '1px solid #E8E4DE', borderRadius: '12px', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
              {enableNesting ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                    <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#111827' }}>
                      🗺️ Visual Roll Sheet Preview
                    </h3>
                    <div style={{ display: 'flex', background: '#FAF8F5', padding: '3px', borderRadius: '8px', border: '1px solid #E8E4DE', gap: '4px' }}>
                      {nestingSheets.map((_, index) => (
                        <button 
                          key={index} 
                          style={{ 
                            padding: '5px 12px', 
                            fontSize: '12px', 
                            fontWeight: '800', 
                            borderRadius: '6px', 
                            border: 'none', 
                            background: activeSheetIndex === index ? '#E4572E' : 'transparent', 
                            color: activeSheetIndex === index ? '#FFFFFF' : '#6B7280', 
                            cursor: 'pointer', 
                            transition: 'all 0.15s ease' 
                          }}
                          onClick={() => setActiveSheetIndex(index)}
                        >
                          Roll #{index + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                    <div style={{ position: 'relative', border: '2px dashed #D1D5DB', background: '#FAF8F5', borderRadius: '8px', padding: '10px', display: 'flex', justifyContent: 'center' }}>
                      <canvas 
                        ref={previewCanvasRef} 
                        style={{ maxWidth: '100%', height: 'auto', display: 'block', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }} 
                      />
                    </div>
                    <span style={{ fontSize: '11px', color: '#6B7280', fontWeight: '500' }}>
                      Interactive Canvas Scale (1 px ≈ 0.1 in) • Efficiency: <strong style={{ color: '#15803D' }}>{nestingSheets[activeSheetIndex]?.efficiency || 0}%</strong> • Used Roll: <strong>{rollW}" × {Math.round(nestingSheets[activeSheetIndex]?.height || 0)}"</strong>
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#111827' }}>
                      📦 Individual Panels ({getItemsToExport().length} pieces)
                    </h3>
                    <span style={{ fontSize: '11px', background: '#FAF8F5', border: '1px solid #E8E4DE', padding: '4px 8px', borderRadius: '6px', fontWeight: '700', color: '#6B7280' }}>
                      Direct High-Resolution Export
                    </span>
                  </div>
                  {getItemsToExport().length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '10px', maxHeight: '420px', overflowY: 'auto', padding: '4px' }}>
                      {getItemsToExport().map((item, idx) => (
                        <div key={idx} style={{ background: '#FAF8F5', border: '1px solid #E8E4DE', borderRadius: '8px', padding: '10px 12px' }}>
                          <span style={{ fontSize: '9px', textTransform: 'uppercase', color: '#C2410C', background: '#FFF0EB', fontWeight: '800', letterSpacing: '0.05em', padding: '2px 6px', borderRadius: '4px', display: 'inline-block' }}>
                            {item.panelType.replace('-', ' ')}
                          </span>
                          <p style={{ fontSize: '13px', fontWeight: '800', margin: '6px 0 4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#111827' }}>
                            {item.playerName || '— (Blank)'}
                          </p>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10px', color: '#6B7280', marginTop: '6px', borderTop: '1px solid #F3F4F6', paddingTop: '6px' }}>
                            <span style={{ fontWeight: '800', color: '#15803D', background: '#DCFCE7', padding: '1px 6px', borderRadius: '4px' }}>Size {item.size}</span>
                            <span style={{ fontWeight: '600' }}>{item.w}" × {item.h}"</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ textAlign: 'center', padding: '60px 20px', background: '#FAF8F5', borderRadius: '10px', border: '1px dashed #D1D5DB', width: '100%' }}>
                      <p style={{ fontSize: '15px', fontWeight: '800', color: '#374151', marginBottom: '6px' }}>📋 Roster is currently empty</p>
                      <p style={{ fontSize: '12px', color: '#6B7280' }}>Go to the <strong>Job Details & Excel Data</strong> tab to import CSV or enter sizes.</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )
      )}

      {/* Glassmorphic Sublimation Checkout Modal */}
      {showPaymentModal && (
        <div className="modal-backdrop" style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(17, 24, 39, 0.65)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '16px'
        }}>
          <div className="fade-in" style={{
            background: '#FFFFFF',
            border: '1px solid #E8E4DE',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '480px',
            padding: '28px',
            position: 'relative',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.15)'
          }}>
            <button 
              onClick={() => {
                setShowPaymentModal(false);
                setIsExporting(false);
                setExportProgressPct(0);
                pendingExportActionRef.current = null;
                setPendingExportAction(null);
                pendingPaymentSummaryRef.current = null;
                setPaymentSummary(null);
              }}
              style={{
                position: 'absolute',
                top: '18px',
                right: '18px',
                background: '#F3F4F6',
                border: '1px solid #E5E7EB',
                borderRadius: '8px',
                color: '#6B7280',
                cursor: 'pointer',
                padding: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <X size={16} />
            </button>

            <h3 style={{ fontSize: '18px', fontWeight: '900', color: '#111827', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <QrCode size={20} style={{ color: '#E4572E' }} />
              <span>
                {paymentSummary?.mode === 'batch'
                  ? 'Batch Preset Checkout'
                  : paymentSummary?.mode === 'preset'
                  ? 'Preset Export Checkout'
                  : 'Sublimation Panel Checkout'}
              </span>
            </h3>

            {paymentSummary?.title && (
              <div style={{ fontSize: '11px', fontWeight: '700', color: '#C2410C', background: '#FFF5F2', border: '1px solid #FCD7C8', borderRadius: '6px', padding: '4px 9px', marginBottom: '10px', display: 'inline-block' }}>
                {paymentSummary.mode === 'batch' ? `📦 ${paymentSummary.title}` : `📁 Preset: ${paymentSummary.title}`}
              </div>
            )}
            
            {(() => {
              const activeSub = (currentUser as any)?.subscription || getSavedSubscription();
              const isOwnerExempt = currentUser?.email?.toLowerCase().trim() === 'fivenest.india@gmail.com';
              const activeRate = getUserJerseyRate(activeSub, includeWatermarkLogo, isOwnerExempt);

              const activeSummary = paymentSummary || (() => {
                const m = getBillingMetrics();
                return {
                  mode: 'studio' as const,
                  totalJerseys: m.totalJerseys,
                  quickSizeCount: m.quickSizeCount,
                  billableUnits: m.billableUnits,
                  isQuickSizeBilling: m.isQuickSizeBilling,
                  hasMixedModes: false,
                  a4Count: m.a4Count,
                  freePanelsCount: m.exportItems.filter(item => item.panelType !== 'back' && item.panelType !== 'a4-print').length,
                  descLabel: ''
                };
              })();

              const {
                mode,
                batchJobCount,
                isQuickSizeBilling,
                hasMixedModes,
                totalJerseys: modalJerseys,
                quickSizeCount,
                billableUnits,
                a4Count,
                freePanelsCount
              } = activeSummary;

              return (
                <>
                  <p style={{ fontSize: '12px', color: '#4B5563', marginBottom: '14px', lineHeight: '1.4' }}>
                    {activeSub && isSubscriptionActive(activeSub) ? (
                      <span style={{ color: '#15803D', fontWeight: '600' }}>
                        🎉 <strong>{activeSub.planName}</strong> active: Billed at <strong>₹{activeRate.toFixed(2)}/{isQuickSizeBilling ? 'size' : 'pc'}</strong>{isQuickSizeBilling ? ' (Quick Size mode)' : ' for Back panels'}. Front &amp; sleeves are free.
                      </span>
                    ) : (
                      <span>
                        {isQuickSizeBilling
                          ? <>Quick Size export is billed strictly by <strong>number of sizes × ₹{activeRate.toFixed(2)}</strong> ({includeWatermarkLogo ? 'with FiveNest tag' : 'standard rate'}). Front, sleeve &amp; collar panels are free.</>
                          : <>Instant payment rendering is billed at <strong>₹3.50/pc</strong> for Back panels with FiveNest label tag (or <strong>₹5.50/pc</strong> standard). Front and sleeve panels are free.</>
                        }
                      </span>
                    )}
                  </p>

                  {/* Pricing Breakdown Card */}
                  <div style={{ background: '#FAF8F5', border: '1px solid #E8E4DE', borderRadius: '10px', padding: '14px 16px', marginBottom: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {mode === 'batch' && batchJobCount && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                        <span style={{ color: '#6B7280' }}>Selected Batch Jobs:</span>
                        <span style={{ fontWeight: '700', color: '#111827' }}>{batchJobCount} jobs</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ color: '#6B7280' }}>{mode === 'batch' ? 'Total Jerseys Across Jobs:' : 'Total Jerseys in Order:'}</span>
                      <span style={{ fontWeight: '700', color: '#111827' }}>
                        {modalJerseys} jerseys{isQuickSizeBilling ? ` (${quickSizeCount} ${quickSizeCount === 1 ? 'size' : 'sizes'})` : ''}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ color: '#6B7280' }}>
                        {isQuickSizeBilling
                          ? 'Quick Size Export Rate:'
                          : hasMixedModes
                          ? 'Batch Billable Units:'
                          : 'Sublimation Export Rate:'}
                      </span>
                      <span style={{ fontWeight: '700', color: '#111827' }}>
                        {billableUnits} {isQuickSizeBilling ? (billableUnits === 1 ? 'size' : 'sizes') : hasMixedModes ? 'units' : 'pcs'} × ₹{activeRate.toFixed(2)} = ₹{(billableUnits * activeRate).toFixed(2)}
                      </span>
                    </div>
                    {a4Count > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                        <span style={{ color: '#6B7280' }}>Charged A4 Prints:</span>
                        <span style={{ fontWeight: '700', color: '#111827' }}>{a4Count} pcs (₹0.50 each) = ₹{(a4Count * 0.50).toFixed(2)}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ color: '#6B7280' }}>Front, Sleeve & Collar Panels:</span>
                      <span style={{ fontWeight: '700', color: '#15803D' }}>{freePanelsCount} pcs (100% FREE)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', borderTop: '1px solid #E8E4DE', paddingTop: '10px', marginTop: '4px' }}>
                      <span style={{ fontWeight: '800', color: '#111827' }}>Total Amount Due:</span>
                      <span style={{ fontWeight: '900', color: '#E4572E', fontSize: '17px' }}>₹{paymentCost.toFixed(2)} INR</span>
                    </div>
                  </div>

                  {/* Subscription Upsell Card */}
                  <div 
                    onClick={() => setShowSubscriptionModal(true)}
                    style={{
                      background: 'linear-gradient(135deg, rgba(228,87,46,0.08) 0%, rgba(245,158,11,0.08) 100%)',
                      border: '1px solid rgba(228,87,46,0.3)',
                      borderRadius: '10px',
                      padding: '9px 12px',
                      marginBottom: '16px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      transition: 'all 0.15s'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '14px' }}>💎</span>
                      <div style={{ fontSize: '11px', color: '#1F2937' }}>
                        <strong>Save up to 43% with Subscriptions</strong> (as low as ₹2.00/pc & Order Portal)
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', fontWeight: '800', color: '#E4572E' }}>
                      View Plans →
                    </span>
                  </div>
                </>
              );
            })()}

            {/* Payment Method Selector */}
            <div style={{ display: 'flex', background: '#F3F4F6', padding: '4px', borderRadius: '10px', border: '1px solid #E5E7EB', gap: '4px', marginBottom: '18px' }}>
              <button 
                type="button"
                onClick={() => setUpiPaymentMethod('wallet')}
                style={{ 
                  flex: 1, 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center', 
                  gap: '6px', 
                  fontSize: '11px', 
                  borderRadius: '8px', 
                  padding: '8px',
                  border: upiPaymentMethod === 'wallet' ? '1px solid #E8E4DE' : 'none',
                  cursor: 'pointer',
                  fontWeight: upiPaymentMethod === 'wallet' ? '800' : '600',
                  background: upiPaymentMethod === 'wallet' ? '#FFFFFF' : 'transparent',
                  color: upiPaymentMethod === 'wallet' ? '#E4572E' : '#6B7280',
                  boxShadow: upiPaymentMethod === 'wallet' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              >
                <Coins size={14} /> Pay via Wallet
              </button>
              <button 
                type="button"
                onClick={() => setUpiPaymentMethod('upi')}
                style={{ 
                  flex: 1, 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center', 
                  gap: '6px', 
                  fontSize: '11px', 
                  borderRadius: '8px', 
                  padding: '8px',
                  border: upiPaymentMethod === 'upi' ? '1px solid #E8E4DE' : 'none',
                  cursor: 'pointer',
                  fontWeight: upiPaymentMethod === 'upi' ? '800' : '600',
                  background: upiPaymentMethod === 'upi' ? '#FFFFFF' : 'transparent',
                  color: upiPaymentMethod === 'upi' ? '#E4572E' : '#6B7280',
                  boxShadow: upiPaymentMethod === 'upi' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              >
                <QrCode size={14} /> Scan UPI QR
              </button>
            </div>

            {/* Wallet Deduct Panel */}
            {upiPaymentMethod === 'wallet' && currentUser && (
              <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ fontSize: '13px', color: '#4B5563' }}>
                  Wallet Balance: <strong style={{ color: currentUser.balance >= paymentCost ? '#15803D' : '#DC2626', fontSize: '15px' }}>₹{currentUser.balance.toFixed(2)}</strong>
                </div>

                {currentUser.balance >= paymentCost ? (
                  <button 
                    className="btn btn-primary"
                    onClick={executePaymentWithWallet}
                    disabled={walletDeducting}
                    style={{ 
                      width: '100%', 
                      padding: '12px', 
                      display: 'flex', 
                      alignItems: 'center', 
                      justifyContent: 'center', 
                      gap: '8px', 
                      borderRadius: '10px', 
                      fontSize: '13px', 
                      fontWeight: '800', 
                      background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)', 
                      color: '#FFFFFF', 
                      border: 'none', 
                      boxShadow: '0 4px 14px rgba(228, 87, 46, 0.3)',
                      cursor: walletDeducting ? 'not-allowed' : 'pointer',
                      opacity: walletDeducting ? 0.8 : 1
                    }}
                  >
                    {walletDeducting ? (
                      <>
                        <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Processing Payment & Starting Export...
                      </>
                    ) : (
                      <>
                        <CheckCircle size={16} /> Deduct ₹{paymentCost.toFixed(2)} & Export High-Res
                      </>
                    )}
                  </button>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ color: '#DC2626', background: '#FEF2F2', border: '1px solid #FECACA', padding: '8px 12px', borderRadius: '8px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                      <AlertTriangle size={14} /> Insufficient balance (₹{currentUser.balance.toFixed(2)}). Add funds below.
                    </div>

                    {/* Direct 1-click Pay Exact Amount */}
                    <button 
                      type="button"
                      onClick={handleDirectUpiPayment}
                      disabled={upiLoading}
                      style={{ 
                        width: '100%', 
                        padding: '11px', 
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center', 
                        gap: '7px', 
                        borderRadius: '9px', 
                        fontSize: '12px', 
                        fontWeight: '800', 
                        background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)', 
                        color: '#FFFFFF', 
                        border: 'none', 
                        boxShadow: '0 4px 12px rgba(228, 87, 46, 0.25)',
                        cursor: upiLoading ? 'not-allowed' : 'pointer'
                      }}
                    >
                      {upiLoading ? <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> : <QrCode size={15} />}
                      <span>Pay Exact ₹{paymentCost.toFixed(2)} via UPI & Export</span>
                    </button>

                    {/* Custom topup input - 5 digits max */}
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <div style={{ position: 'relative', flex: 1 }}>
                        <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#E4572E', fontWeight: '700', fontSize: '13px' }}>₹</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={5}
                          placeholder="Enter amount"
                          value={customTopupAmount}
                          onChange={(e) => {
                            const cleaned = e.target.value.replace(/[^0-9]/g, '').slice(0, 5);
                            setCustomTopupAmount(cleaned);
                            const v = parseInt(cleaned, 10);
                            if (v > 50000) {
                              setTopupMessage({ text: 'Maximum recharge limit is ₹50,000/-', ok: false });
                            } else {
                              setTopupMessage(null);
                            }
                          }}
                          style={{
                            width: '100%',
                            padding: '9px 10px 9px 26px',
                            background: '#FFFFFF',
                            border: '1px solid #D1D5DB',
                            borderRadius: '8px',
                            color: '#111827',
                            fontSize: '13px',
                            outline: 'none',
                            boxSizing: 'border-box'
                          }}
                        />
                      </div>
                      <button
                        onClick={handleCustomTopup}
                        disabled={topupLoading}
                        style={{
                          padding: '9px 14px',
                          background: '#FFF0EB',
                          border: '1px solid #FCD7C8',
                          borderRadius: '8px',
                          color: '#E4572E',
                          fontSize: '11px',
                          fontWeight: '800',
                          cursor: topupLoading ? 'not-allowed' : 'pointer',
                          whiteSpace: 'nowrap',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}
                      >
                        {topupLoading ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : null}
                        Add to Wallet
                      </button>
                    </div>

                    {topupMessage && (
                      <div style={{
                        fontSize: '11px',
                        padding: '6px 10px',
                        borderRadius: '6px',
                        background: topupMessage.ok ? '#DCFCE7' : '#FEF2F2',
                        color: topupMessage.ok ? '#15803D' : '#DC2626',
                        border: `1px solid ${topupMessage.ok ? '#86EFAC' : '#FECACA'}`
                      }}>
                        {topupMessage.text}
                      </div>
                    )}

                    <button 
                      className="btn btn-secondary"
                      onClick={() => setShowSubscriptionModal(true)}
                      style={{ 
                        width: '100%', 
                        padding: '10px', 
                        fontSize: '11px', 
                        fontWeight: '800', 
                        borderRadius: '8px', 
                        background: 'linear-gradient(135deg, rgba(228,87,46,0.1) 0%, rgba(245,158,11,0.1) 100%)', 
                        border: '1px solid rgba(228,87,46,0.3)', 
                        color: '#E4572E',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        cursor: 'pointer'
                      }}
                    >
                      <Award size={13} />
                      <span>💎 View Subscription & Recharge Plans</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* UPI QR Scanner Panel */}
            {upiPaymentMethod === 'upi' && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', position: 'relative' }}>
                {upiLoading ? (
                  <div style={{ height: '220px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '12px' }}>
                    <Loader2 size={36} className="spin" style={{ color: '#E4572E' }} />
                    <p style={{ fontSize: '13px', color: '#1F2937', fontWeight: '700', margin: 0 }}>Waiting for UPI Payment...</p>
                    <p style={{ fontSize: '11px', color: '#6B7280', margin: 0, textAlign: 'center' }}>
                      Approve payment on your phone in GPay, PhonePe, or Paytm.<br />Export will start immediately upon confirmation.
                    </p>
                  </div>
                ) : (
                  <>
                    <div 
                      onClick={handleDirectUpiPayment}
                      style={{ 
                        width: '100%',
                        padding: '22px 18px', 
                        background: 'linear-gradient(180deg, #FFFFFF 0%, #FFF8F5 100%)', 
                        borderRadius: '16px', 
                        border: '2px solid #FCD7C8',
                        boxShadow: '0 8px 24px rgba(228, 87, 46, 0.12)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '14px',
                        cursor: 'pointer',
                        transition: 'all 0.2s ease',
                        boxSizing: 'border-box'
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#E4572E')}
                      onMouseLeave={(e) => (e.currentTarget.style.borderColor = '#FCD7C8')}
                    >
                      <div style={{
                        width: '54px',
                        height: '54px',
                        borderRadius: '50%',
                        background: 'linear-gradient(135deg, #FFF0EB 0%, #FFE4D6 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#E4572E',
                        boxShadow: '0 4px 12px rgba(228, 87, 46, 0.2)'
                      }}>
                        <QrCode size={28} />
                      </div>

                      <div style={{ textAlign: 'center' }}>
                        <div style={{ fontSize: '15px', fontWeight: '800', color: '#1F2937', marginBottom: '4px' }}>
                          Instant UPI & QR by Razorpay
                        </div>
                        <div style={{ fontSize: '12px', color: '#6B7280' }}>
                          Amount Due: <strong style={{ color: '#E4572E', fontSize: '15px' }}>₹{paymentCost.toFixed(2)} INR</strong>
                        </div>
                      </div>

                      {/* Supported UPI Badges */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
                        {['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'UPI QR'].map((badge) => (
                          <span 
                            key={badge} 
                            style={{ 
                              padding: '3px 8px', 
                              background: '#FFFFFF', 
                              border: '1px solid #E5E7EB', 
                              borderRadius: '6px', 
                              fontSize: '10px', 
                              fontWeight: '700', 
                              color: '#374151' 
                            }}
                          >
                            {badge}
                          </span>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDirectUpiPayment();
                        }}
                        style={{
                          width: '100%',
                          padding: '13px 18px',
                          background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '10px',
                          fontSize: '13px',
                          fontWeight: '800',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '8px',
                          boxShadow: '0 4px 14px rgba(228, 87, 46, 0.35)',
                          transition: 'all 0.2s'
                        }}
                      >
                        <QrCode size={16} />
                        <span>⚡ Open Live Razorpay QR (₹{paymentCost.toFixed(2)})</span>
                      </button>

                      <p style={{ fontSize: '11px', color: '#6B7280', margin: 0, textAlign: 'center', lineHeight: 1.4 }}>
                        🔒 Click above to open Razorpay's live UPI QR popup.<br />
                        <strong>Export starts automatically</strong> the instant your phone payment confirms.
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}
            
            <button 
              className="btn btn-secondary" 
              onClick={() => {
                setShowPaymentModal(false);
                setIsExporting(false);
                setExportProgressPct(0);
                pendingExportActionRef.current = null;
                setPendingExportAction(null);
              }}
              style={{ width: '100%', marginTop: '14px', padding: '9px', borderRadius: '8px', fontSize: '12px', background: '#FAF8F5', border: '1px solid #E8E4DE', color: '#6B7280' }}
            >
              Cancel Transaction
            </button>
          </div>
        </div>
      )}

      {/* ── Animated Export Processing Modal ── */}
      <ExportProcessingModal
        isOpen={isExporting}
        progress={exportProgressPct}
        statusText={exportProgress}
        totalPanels={getItemsToExport().length}
        orderName={metadata.customerName ? `${metadata.customerName} — Order ${metadata.orderNum || '#'}` : undefined}
        colorProfile={colorProfile}
      />

      {/* ── Subscription & Recharge Plans Modal ── */}
      <SubscriptionModal
        isOpen={showSubscriptionModal}
        onClose={() => setShowSubscriptionModal(false)}
        currentUser={currentUser}
        onUserUpdate={onUserChange}
        onOpenLogin={onOpenLogin}
      />

      {/* ── Save Advance Design Preset Modal ── */}
      {showSavePresetModal && (
        <div 
          style={{ 
            position: 'fixed', 
            inset: 0, 
            background: 'rgba(0,0,0,0.6)', 
            backdropFilter: 'blur(4px)',
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center', 
            zIndex: 9999,
            padding: '16px' 
          }}
          onClick={() => setShowSavePresetModal(false)}
        >
          <div 
            style={{ 
              background: '#FFFFFF', 
              borderRadius: '16px', 
              maxWidth: '480px', 
              width: '100%', 
              padding: '24px', 
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#FFF0EB', border: '1px solid #FCD7C8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Save size={18} style={{ color: '#E4572E' }} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '900', color: '#111827' }}>
                    Save Advance Design Preset
                  </h3>
                  <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#6B7280' }}>
                    Stores complete job data: Artwork + CSV roster + Order details
                  </p>
                </div>
              </div>
              <button 
                type="button" 
                onClick={() => setShowSavePresetModal(false)} 
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9CA3AF' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <label style={{ fontSize: '11px', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Job / Preset Name (Editable):
              </label>
              <input
                type="text"
                value={newPresetNameInput}
                onChange={(e) => setNewPresetNameInput(e.target.value)}
                placeholder="e.g. Mumbai Indians - Order #104"
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1.5px solid #D1D5DB',
                  fontSize: '13px',
                  fontWeight: '600',
                  outline: 'none',
                  color: '#111827'
                }}
                autoFocus
              />
            </div>

            {/* Included Content Summary Box */}
            <div style={{ background: '#FAF8F5', border: '1px solid #E8E4DE', borderRadius: '10px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11px', color: '#4B5563' }}>
              <div style={{ fontWeight: '800', color: '#111827', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckCircle2 size={13} style={{ color: '#10B981' }} />
                <span>Package Contents:</span>
              </div>
              <div>• <strong>Artwork Config:</strong> Front, Back, Sleeves, Collar &amp; A4 styling</div>
              <div>• <strong>CSV Roster:</strong> {records.length} player row{records.length !== 1 ? 's' : ''} ({records.reduce((acc, r) => acc + (Number(r.qty) || 1), 0)} jerseys)</div>
              <div>• <strong>Order Metadata:</strong> Customer ({metadata.customerName || 'None'}), Order #{metadata.orderNum || '01'}, Sizing grid</div>
              <div style={{ marginTop: '4px', fontSize: '10px', color: '#92400E', background: '#FEF3C7', padding: '4px 8px', borderRadius: '6px' }}>
                ⏳ <strong>Validity:</strong> Presets remain active in online storage for <strong>3 days</strong> (Capacity: up to 10 presets).
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '6px' }}>
              <button
                type="button"
                onClick={() => setShowSavePresetModal(false)}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '8px',
                  background: '#FAF8F5',
                  border: '1px solid #E8E4DE',
                  color: '#4B5563',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveAdvancePreset}
                style={{
                  flex: 2,
                  padding: '10px',
                  borderRadius: '8px',
                  background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: '800',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(228,87,46,0.3)'
                }}
              >
                Save Advance Preset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Continuous Multi-Job Batch Export Live Progress Modal ── */}
      {showBatchModal && (
        <div 
          style={{ 
            position: 'fixed', 
            inset: 0, 
            background: 'rgba(0,0,0,0.7)', 
            backdropFilter: 'blur(6px)',
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center', 
            zIndex: 9999,
            padding: '16px' 
          }}
        >
          <div 
            style={{ 
              background: '#FFFFFF', 
              borderRadius: '16px', 
              maxWidth: '520px', 
              width: '100%', 
              padding: '24px', 
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
              textAlign: 'center'
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: '#EFF6FF', border: '2px solid #BFDBFE', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Zap size={24} style={{ color: '#2563EB', animation: 'pulse 1.5s infinite' }} />
              </div>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '900', color: '#111827' }}>
                Continuous Batch Export in Progress
              </h3>
              <div style={{ fontSize: '12px', fontWeight: '700', color: '#E4572E' }}>
                Exporting Job {batchCurrentJobIndex} of {batchTotalJobs}: "{batchCurrentJobName}"
              </div>
            </div>

            {/* Overall Batch Progress Indicator */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: '700', color: '#6B7280' }}>
                <span>Overall Batch Progress</span>
                <span>Job {batchCurrentJobIndex} / {batchTotalJobs}</span>
              </div>
              <div style={{ width: '100%', height: '8px', background: '#F3F4F6', borderRadius: '9999px', overflow: 'hidden' }}>
                <div 
                  style={{ 
                    height: '100%', 
                    background: 'linear-gradient(90deg, #3B82F6 0%, #10B981 100%)', 
                    borderRadius: '9999px',
                    transition: 'width 0.3s ease',
                    width: `${Math.round(((batchCurrentJobIndex - 1) / Math.max(1, batchTotalJobs)) * 100 + (batchPanelPct / Math.max(1, batchTotalJobs)))}%`
                  }} 
                />
              </div>
            </div>

            {/* Current Job Rendering Status Box */}
            <div style={{ background: '#FAF8F5', border: '1px solid #E8E4DE', borderRadius: '10px', padding: '14px', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: '800', color: '#111827' }}>
                <span>Current Job Status</span>
                <span>{batchPanelPct}%</span>
              </div>
              <div style={{ width: '100%', height: '6px', background: '#E5E7EB', borderRadius: '9999px', overflow: 'hidden' }}>
                <div 
                  style={{ 
                    height: '100%', 
                    background: '#E4572E', 
                    borderRadius: '9999px',
                    transition: 'width 0.2s ease',
                    width: `${batchPanelPct}%`
                  }} 
                />
              </div>
              <div style={{ fontSize: '11px', color: '#4B5563', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {batchPanelStatus || 'Rendering panels...'}
              </div>
            </div>

            <div style={{ fontSize: '11px', color: '#6B7280', lineHeight: 1.5 }}>
              🔒 <strong>Automatic Sequential Downloads:</strong> Please do not close or refresh this tab while the continuous export is active. Each job's ZIP file downloads automatically one by one.
            </div>

            <button
              type="button"
              onClick={() => {
                if (confirm("Stop continuous batch export? Any jobs already exported will be preserved in your downloads.")) {
                  abortBatchRef.current = true;
                  setShowBatchModal(false);
                  setIsBatchExporting(false);
                }
              }}
              style={{
                padding: '9px 16px',
                borderRadius: '8px',
                background: '#FEF2F2',
                border: '1px solid #FECACA',
                color: '#DC2626',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer',
                marginTop: '4px'
              }}
            >
              Cancel / Stop Batch Export
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
NestingView.displayName = 'NestingView';

