/** File export helpers (browser only). */

export function download(filename: string, data: string | Blob, mime = 'application/octet-stream'): void {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Rasterise a standalone SVG document to PNG via a canvas. */
export function svgToPng(svg: string, width: number, height: number, scale = 2, after?: (ctx: CanvasRenderingContext2D, pxWidth: number, pxHeight: number, k: number) => void): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      // keep the bitmap within what browsers will reliably allocate
      const k = Math.min(scale, 6000 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * k);
      canvas.height = Math.round(height * k);
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas is not available'));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      after?.(ctx, canvas.width, canvas.height, k);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The SVG could not be rasterised'));
    };
    img.src = url;
  });
}

/**
 * Hand a file to the device's share sheet where there is one that takes files
 * (phones: save to photos, send to a friend), otherwise download it.
 * Resolves to how it went; a share the person cancels counts as shared.
 */
export async function shareOrDownload(filename: string, blob: Blob, title: string): Promise<'shared' | 'downloaded'> {
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (touch && nav.canShare?.({ files: [file] }) && typeof nav.share === 'function') {
    try {
      await nav.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if ((err as Error).name === 'AbortError') return 'shared';
    }
  }
  download(filename, blob);
  return 'downloaded';
}
