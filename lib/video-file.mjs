import { createWriteStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
export const VIDEO_TIMEOUT_MS = 90 * 60 * 1000;

// Both local uploads and the WeChat connector stream to disk, never to a base64 JSON body.
export async function storeVideoStream(stream, signal) {
  const directory = await mkdtemp(join(tmpdir(), 'zhiyi-source-'));
  const path = join(directory, 'video');
  const dispose = () => rm(directory, { recursive: true, force: true });
  const source = typeof stream.getReader === 'function' ? Readable.fromWeb(stream) : stream;
  const cancel = () => source.destroy(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  let size = 0;
  try {
    signal.throwIfAborted();
    const limiter = new Transform({
      transform(chunk, encoding, callback) {
        size += chunk.length;
        if (size > MAX_VIDEO_BYTES) {
          callback(Object.assign(new Error('视频超过本机单文件 512 MB 容量，请使用较低清晰度版本。'), { mediaCode: 'MEDIA_INVALID' }));
          return;
        }
        callback(null, chunk);
      }
    });
    // pipeline owns back-pressure, teardown and the AbortSignal; no per-chunk write syscall.
    await pipeline(source, limiter, createWriteStream(path), { signal });
    signal.throwIfAborted();
    const file = await open(path, 'r');
    try {
      const header = Buffer.alloc(16);
      await file.read(header, 0, header.length, 0);
      const mime = header.toString('ascii', 4, 8) === 'ftyp' ? 'video/mp4' : header.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')) ? 'video/webm' : null;
      if (!mime || size < 16) throw new Error('未取得完整的 MP4、MOV 或 WebM 视频文件。');
      return { kind: 'video', name: 'video.mp4', mime, path, size, dispose };
    } finally {
      await file.close();
    }
  } catch (error) {
    await dispose();
    if (!error.mediaCode) error.mediaCode = 'MEDIA_INVALID';
    throw error;
  } finally { signal.removeEventListener('abort', cancel); source.destroy(); }
}
