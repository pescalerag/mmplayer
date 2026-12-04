import { assertEditableMetadataTargets, buildMetadataBatch } from '../utils/metadataBatch';
import { MetadataEditorService } from '../services/MetadataEditorService';
import { requestWritePermission, updateMetadataBatch } from '../../modules/native-audio-scanner';
import type Track from '../database/models/Track';

jest.mock('../services/ScannerService', () => ({ ScannerService: { syncLibrary: jest.fn() } }));
jest.mock('../../modules/native-audio-scanner', () => ({
  requestWritePermission: jest.fn(),
  updateMetadataBatch: jest.fn(),
}));

describe('shared metadata edit planning', () => {
  it('rejects a mixed write before any files are changed', () => {
    const local = { fileUrl: 'file:///Music/Song.mp3' };
    expect(() => assertEditableMetadataTargets([local])).not.toThrow();
    expect(() => assertEditableMetadataTargets([local, { fileUrl: 'mmplayer-remote://track/id' }])).toThrow('metadata_editor.read_only');
    expect(() => assertEditableMetadataTargets([{ fileUrl: 'mmplayer-media://track/id', sourceId: 'source' }])).toThrow('metadata_editor.read_only');
  });
  it('rejects edits to remote files before the Android permission or writer calls', async () => {
    const track = { fileUrl: 'mmplayer-remote://track/id', sourceId: 'source' } as Track;
    await expect(MetadataEditorService.saveMetadata([track], { title: 'Changed' }, false)).rejects.toThrow('metadata_editor.read_only');
    expect(requestWritePermission).not.toHaveBeenCalled();
    expect(updateMetadataBatch).not.toHaveBeenCalled();
  });
  it('avoids file writes when no fields changed', () => {
    expect(buildMetadataBatch([{ fileUrl: 'file:///Music/Song.mp3' }], {}, false)).toEqual([]);
  });
  it('keeps single-track title, track and disc edits in the file payload', () => {
    const [item] = buildMetadataBatch([{ fileUrl: 'file:///Music/Song.flac' }], { title: 'New title', trackNumber: '4', discNumber: '2', year: '2026' }, false);
    expect(item.filePath).toBe('file:///Music/Song.flac');
    expect(item.metadata).toMatchObject({ title: 'New title', trackNumber: 4, discNumber: 2, year: 2026 });
  });
  it('applies batch fields without copying a title to every song, and numbers files across discs correctly', () => {
    const items = buildMetadataBatch([
      { fileUrl: 'file:///Music/1-02%20Song.mp3' },
      { fileUrl: 'file:///Music/2-03%20Other.flac' },
      { fileUrl: 'file:///Music/No-number.wav' },
    ], { title: 'Do not reuse', artist: 'Artist', genre: 'Rock' }, true, true);
    expect(items.map(item => item.metadata.trackNumber)).toEqual([2, 3, 3]);
    expect(items.every(item => item.metadata.title === null && item.metadata.artist === 'Artist' && item.metadata.genre === 'Rock')).toBe(true);
  });
});
