import { writeFile } from 'node:fs/promises';

export async function downloadToFile(url, filePath) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (!response.ok) {
        const error = new Error(`Image download failed (${response.status})`);
        error.status = response.status;
        throw error;
      }
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.startsWith('image/') || contentType.includes('svg')) {
        const error = new Error('Scene image is a fallback visual, not a video frame.');
        error.status = 422;
        throw error;
      }
      await writeFile(filePath, Buffer.from(await response.arrayBuffer()));
      return;
    } catch (error) {
      const retryable = !Number.isInteger(error.status) || [408, 429].includes(error.status) || error.status >= 500;
      if (!retryable || attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}