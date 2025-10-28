import http from 'http';
import fs from 'fs';
import path from 'path';
import url from 'url';

const PORT = Number(process.env.PORT || 3000);
export const DEFAULT_VIDEO = process.env.VIDEO_PATH || path.join(process.cwd(), 'videos', 'sample.mp4');

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.ogg':
    case '.ogv':
      return 'video/ogg';
    case '.m4v':
      return 'video/x-m4v';
    default:
      return 'application/octet-stream';
  }
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

function serveIndex(res: http.ServerResponse) {
  // API-style root response with basic service info
  json(res, 200, {
    status: 'ok',
    name: 'video-stream-nodejs',
    version: '1.0.0',
    routes: ['/video'],
    defaultVideo: DEFAULT_VIDEO,
  });
}

function serveVideo(req: http.IncomingMessage, res: http.ServerResponse) {
  const videoPathFromQuery = (() => {
    try {
      const parsed = url.parse(req.url || '', true);
      const q = parsed.query || {};
      const qp = (q as any)['path'];
      return typeof qp === 'string' ? qp : undefined;
    } catch {
      return undefined;
    }
  })();

  const filePath = videoPathFromQuery ? path.resolve(qsDecode(videoPathFromQuery)) : DEFAULT_VIDEO;

  if (!fs.existsSync(filePath)) {
    const msg = `Video file not found: ${filePath}`;
    return json(res, 404, { error: 'not_found', message: msg });
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch (e) {
    return json(res, 500, { error: 'stat_failed', message: 'Failed to read file stats' });
  }

  const fileSize = stat.size;
  const range = req.headers.range;
  const contentType = getContentType(filePath);

  if (!range) {
    // No range specified: stream entire file
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': fileSize,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
    stream.on('error', () => {
      if (!res.headersSent) json(res, 500, { error: 'stream_error' });
      else res.end();
    });
    return;
  }

  // Parse Range: bytes=start-end
  const CHUNK_SIZE_DEFAULT = 1_000_000; // 1MB
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) {
    res.writeHead(416, { 'Content-Range': `bytes */${fileSize}`, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'invalid_range', message: 'Malformed Range header' }));
    return;
  }

  let start = match[1] ? parseInt(match[1], 10) : 0;
  let end = match[2] ? parseInt(match[2], 10) : Math.min(start + CHUNK_SIZE_DEFAULT - 1, fileSize - 1);

  if (Number.isNaN(start)) start = 0;
  if (Number.isNaN(end)) end = Math.min(start + CHUNK_SIZE_DEFAULT - 1, fileSize - 1);

  // validate
  if (start >= fileSize || start > end) {
    res.writeHead(416, { 'Content-Range': `bytes */${fileSize}`, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'invalid_range', message: 'Requested range not satisfiable' }));
    return;
  }
  end = Math.min(end, fileSize - 1);

  const chunkSize = end - start + 1;
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${fileSize}`,
    'Accept-Ranges': 'bytes',
    'Content-Length': chunkSize,
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });

  const stream = fs.createReadStream(filePath, { start, end });
  stream.pipe(res);
  stream.on('error', () => {
    if (!res.headersSent) json(res, 500, { error: 'stream_error' });
    else res.end();
  });
}

function qsDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function requestHandler(req: http.IncomingMessage, res: http.ServerResponse) {
  const method = req.method || 'GET';
  const pathname = url.parse(req.url || '/').pathname || '/';

  if (method === 'GET' && pathname === '/') {
    return serveIndex(res);
  }
  if (method === 'GET' && pathname === '/video') {
    return serveVideo(req, res);
  }

  return json(res, 404, { error: 'not_found', message: 'Not Found' });
}

export function buildServer() {
  return http.createServer(requestHandler);
}

// Only start listening when this file is executed directly (not when imported by tests)
if (typeof require !== 'undefined' && require.main === module) {
  const server = buildServer();
  server.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`Video streaming server listening on http://localhost:${PORT}`);
    if (!fs.existsSync(DEFAULT_VIDEO)) {
      console.warn(`Note: default video not found at ${DEFAULT_VIDEO}. Set VIDEO_PATH env var to a valid file.`);
    }
  });
}
