/** @jest-environment node */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopCloudLibrary } from '../../apps/desktop/src/main/cloudLibrary';
import { mediaResponse } from '../../apps/desktop/src/main/media';

jest.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: jest.fn(() => true),
    decryptString: (value: Buffer) => value.toString('utf8'),
    encryptString: (value: string) => Buffer.from(value),
  },
}));

test('desktop reopens stored connections and forwards audio ranges through the existing protocol', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mmplayer-cloud-'));
  const fetcher = jest.spyOn(global, 'fetch');
  try {
    const cloud = desktopCloudLibrary(dir);
    await expect(cloud.command({ op: 'list' })).resolves.toEqual([]);
    fetcher.mockResolvedValueOnce(Response.json({ id: 'source', name: 'Music' }));
    await cloud.command({ op: 'add', url: 'https://music.test', token: 'private-token' });
    const reopened = desktopCloudLibrary(dir);
    await expect(reopened.command({ op: 'list' })).resolves.toEqual([
      { id: 'source', label: 'Music', connected: true, url: 'https://music.test' },
    ]);
    const m4a = { id: 'remote-id', title: 'Track', artist: 'Artist', album: 'Album', duration: 1, format: 'm4a' };
    fetcher.mockResolvedValueOnce(Response.json({ tracks: [m4a], nextCursor: null }));
    await expect(reopened.command({ op: 'page', id: 'source', cursor: null })).resolves.toMatchObject({
      tracks: [m4a], nextCursor: null,
    });
    const picture = { id: 'a'.repeat(64), type: 'image/png', base64: 'AA==' };
    fetcher.mockResolvedValueOnce(Response.json(picture));
    await expect(reopened.command({ op: 'cover', id: 'source', trackId: 'remote-id' })).resolves.toEqual(picture);
    const request = new Request('mmplayer-media://track/local-id', { headers: { Range: 'bytes=2-3' } });
    fetcher.mockResolvedValueOnce(new Response('ok', {
      status: 206,
      headers: { 'Content-Range': 'bytes 2-3/4', 'Content-Length': '2', 'Content-Type': 'audio/mpeg', 'X-Private': 'secret' },
    }));
    const response = await mediaResponse(request, async () => null, id => {
      expect(id).toBe('local-id');
      return reopened.audio(request, 'source', 'remote-id');
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe('bytes 2-3/4');
    expect(response.headers.has('X-Private')).toBe(false);
    expect(await response.text()).toBe('ok');
    const [, options] = fetcher.mock.calls.at(-1)!;
    const headers = new Headers(options?.headers);
    expect(headers.get('Authorization')).toBe('Bearer private-token');
    expect(headers.get('Range')).toBe('bytes=2-3');
    fetcher.mockRejectedValueOnce(new Error('offline'));
    expect((await reopened.audio(new Request(request.url, { method: 'HEAD' }), 'source', 'remote-id')).status).toBe(502);
    await reopened.command({ op: 'disconnect', id: 'source' });
    expect((await desktopCloudLibrary(dir).audio(request, 'source', 'remote-id')).status).toBe(404);
  } finally {
    fetcher.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});
