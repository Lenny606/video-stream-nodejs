import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildServer } from './index';

function makeTempFile(content: Buffer | string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-test-'));
  const file = path.join(dir, 'sample.bin');
  fs.writeFileSync(file, content);
  return { dir, file };
}

describe('API responses', () => {
  it('GET / should return API JSON', async () => {
    const app = buildServer();
    const res = await request(app).get('/').expect(200).expect('Content-Type', /application\/json/);
    expect(res.body).toEqual(expect.objectContaining({ status: 'ok', name: 'video-stream-nodejs' }));
    expect(res.body.routes).toContain('/video');
  });

  it('GET /unknown returns 404 JSON', async () => {
    const app = buildServer();
    const res = await request(app).get('/nope').expect(404).expect('Content-Type', /application\/json/);
    expect(res.body.error).toBe('not_found');
  });
});

describe('/video endpoint', () => {
  it('returns 404 JSON if file not found', async () => {
    const app = buildServer();
    const badPath = path.join(os.tmpdir(), 'does-not-exist', 'missing.mp4');
    const res = await request(app)
      .get('/video')
      .query({ path: badPath })
      .expect(404)
      .expect('Content-Type', /application\/json/);
    expect(res.body.error).toBe('not_found');
  });

  it('returns 416 for malformed range with JSON body', async () => {
    const app = buildServer();
    const tmp = makeTempFile(Buffer.alloc(1024, 0));
    const res = await request(app)
      .get('/video')
      .query({ path: tmp.file })
      .set('Range', 'bytes=abc-def')
      .expect(416);
    expect(res.headers['content-range']).toMatch(/\*\/(\d+)/);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.error).toBe('invalid_range');
  });

  it('streams partial content with valid range', async () => {
    const app = buildServer();
    const tmp = makeTempFile(Buffer.from('Hello World'));
    const res = await request(app)
      .get('/video')
      .query({ path: tmp.file })
      .set('Range', 'bytes=0-4')
      .expect(206);
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['content-range']).toMatch(/^bytes 0-4\/(\d+)/);
    expect(res.headers['content-length']).toBe('5');
  });
});
