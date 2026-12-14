import { jsPDF } from 'jspdf';

export interface PreparedPdfLogo {
  dataUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
}

const logoCache = new Map<string, PreparedPdfLogo | null>();
const inflightLoads = new Map<string, Promise<PreparedPdfLogo | null>>();

const isNearWhite = (r: number, g: number, b: number, threshold = 242) =>
  r >= threshold && g >= threshold && b >= threshold;

const stripOpaqueWhiteBorder = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // If image already contains transparency, preserve original anti-aliased alpha as-is
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      return;
    }
  }

  const cornerOffsets = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ];
  const allCornersWhite = cornerOffsets.every((idx) =>
    isNearWhite(data[idx], data[idx + 1], data[idx + 2])
  );
  if (!allCornersWhite) return;

  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const enqueue = (pIdx: number) => {
    if (visited[pIdx]) return;
    const o = pIdx * 4;
    if (!isNearWhite(data[o], data[o + 1], data[o + 2], 235)) return;
    visited[pIdx] = 1;
    queue[tail++] = pIdx;
  };

  for (let x = 0; x < width; x++) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(y * width);
    enqueue(y * width + (width - 1));
  }

  while (head < tail) {
    const pIdx = queue[head++];
    const o = pIdx * 4;
    const minChannel = Math.min(data[o], data[o + 1], data[o + 2]);

    if (minChannel >= 246) {
      data[o + 3] = 0;
    } else {
      // Soft feather at anti-aliased edge
      const alphaFactor = Math.max(0, Math.min(1, (246 - minChannel) / 14));
      data[o + 3] = Math.round(data[o + 3] * alphaFactor);
    }

    const x = pIdx % width;
    const y = (pIdx - x) / width;

    if (x > 0) enqueue(pIdx - 1);
    if (x < width - 1) enqueue(pIdx + 1);
    if (y > 0) enqueue(pIdx - width);
    if (y < height - 1) enqueue(pIdx + width);
  }

  ctx.putImageData(imageData, 0, 0);
};

const loadImageElement = (src: string, useCors: boolean): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors && !src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load logo image'));
    img.src = src;
  });

const convertToTransparentPng = async (logoUrl: string): Promise<PreparedPdfLogo | null> => {
  if (typeof document === 'undefined') return null;

  let objectUrl: string | null = null;
  try {
    let img: HTMLImageElement;
    try {
      img = await loadImageElement(logoUrl, true);
    } catch {
      if (logoUrl.startsWith('data:')) return null;
      const response = await fetch(logoUrl);
      if (!response.ok) return null;
      const blob = await response.blob();
      objectUrl = URL.createObjectURL(blob);
      img = await loadImageElement(objectUrl, false);
    }

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    stripOpaqueWhiteBorder(ctx, width, height);

    const pngDataUrl = canvas.toDataURL('image/png');
    return {
      dataUrl: pngDataUrl,
      width,
      height,
      aspectRatio: width / height,
    };
  } catch (err) {
    console.warn('Could not convert PDF logo to transparent PNG:', err);
    return null;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
};

export const getCachedPdfLogo = (logoUrl?: string): PreparedPdfLogo | null | undefined => {
  if (!logoUrl) return null;
  return logoCache.get(logoUrl);
};

export const preparePdfLogo = async (logoUrl?: string): Promise<PreparedPdfLogo | null> => {
  if (!logoUrl) return null;

  if (logoCache.has(logoUrl)) {
    return logoCache.get(logoUrl) ?? null;
  }

  const existing = inflightLoads.get(logoUrl);
  if (existing) {
    return existing;
  }

  const promise = convertToTransparentPng(logoUrl).then((result) => {
    logoCache.set(logoUrl, result);
    inflightLoads.delete(logoUrl);
    return result;
  });

  inflightLoads.set(logoUrl, promise);
  return promise;
};

export const fitLogoInBox = (
  logo: PreparedPdfLogo,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } => {
  const ratio = logo.aspectRatio > 0 ? logo.aspectRatio : 1;
  let width = maxWidth;
  let height = width / ratio;

  if (height > maxHeight) {
    height = maxHeight;
    width = height * ratio;
  }

  return { width, height };
};

export const drawPdfHeader = (
  doc: jsPDF,
  options: {
    brandTitle: string;
    reportTitle: string;
    logo: PreparedPdfLogo | null;
    marginX?: number;
  }
): number => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = options.marginX ?? 14;

  // Top Nova Teal accent bar
  doc.setFillColor(0, 139, 139);
  doc.rect(0, 0, pageWidth, 3.5, 'F');

  // Clean white header band so transparent logo renders with crisp contrast and zero box
  let titleX = marginX;
  if (options.logo) {
    try {
      const { width, height } = fitLogoInBox(options.logo, 38, 16);
      const logoY = 6 + (16 - height) / 2;
      doc.addImage(options.logo.dataUrl, 'PNG', marginX, logoY, width, height, undefined, 'FAST');
      titleX = marginX + width + 6;
    } catch (err) {
      console.warn('Could not draw PDF header logo:', err);
    }
  }

  doc.setTextColor(0, 139, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(options.brandTitle.toUpperCase(), titleX, 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(95, 105, 110);
  doc.text(options.reportTitle, titleX, 21);

  // Subtle teal divider line
  doc.setDrawColor(0, 139, 139);
  doc.setLineWidth(0.45);
  doc.line(marginX, 25.5, pageWidth - marginX, 25.5);

  // Reset text defaults
  doc.setTextColor(60, 60, 60);
  doc.setFont('helvetica', 'normal');

  return 34;
};
