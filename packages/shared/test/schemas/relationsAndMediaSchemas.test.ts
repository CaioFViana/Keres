import { describe, expect, it } from 'vitest';
import {
  CreateCharacterRelationDataSchema,
  CreateEffectDataSchema,
  CreateGalleryDataSchema,
  CreateLocationRelationDataSchema,
  CreateItemDataSchema,
  extensionForMimeType,
  galleryHasFile,
  isSupportedMediaMimeType,
  mediaTypeForMimeType,
  normalizeGalleryLink,
  MediaBlobStatusRequestSchema,
  MediaBlobStatusResponseSchema,
  PartialCharacterRelationSchema,
  PartialLocationRelationSchema,
} from '../../index';

describe('relation and media contracts', () => {
  it('rejects self-referential character and location relations while permitting partial patches', () => {
    expect(() =>
      CreateCharacterRelationDataSchema.parse({
        character1Id: '01ARZ3NDEKTSV4RRFFQ69G5F01',
        character2Id: '01ARZ3NDEKTSV4RRFFQ69G5F01',
        relationType: 'siblings',
      }),
    ).toThrow(/identical/i);
    expect(() =>
      CreateLocationRelationDataSchema.parse({
        locationAId: '01ARZ3NDEKTSV4RRFFQ69G5F01',
        locationBId: '01ARZ3NDEKTSV4RRFFQ69G5F01',
        relationType: 'contains',
      }),
    ).toThrow(/identical/i);
    expect(
      PartialCharacterRelationSchema.parse({ character1Id: '01ARZ3NDEKTSV4RRFFQ69G5F02' }),
    ).toEqual({
      character1Id: '01ARZ3NDEKTSV4RRFFQ69G5F02',
    });
    expect(
      PartialLocationRelationSchema.parse({
        locationAId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
        locationBId: '01ARZ3NDEKTSV4RRFFQ69G5F04',
      }),
    ).toEqual({
      locationAId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
      locationBId: '01ARZ3NDEKTSV4RRFFQ69G5F04',
    });
  });

  it('provides null and boolean defaults for item, effect, and gallery creation', () => {
    expect(CreateItemDataSchema.parse({ name: 'Chave' })).toEqual({
      name: 'Chave',
      characterOwnerId: null,
      category: null,
      description: null,
      initialState: null,
      isFavorite: false,
      extraNotes: null,
    });
    expect(
      CreateEffectDataSchema.parse({
        entityType: 'Scene',
        entityId: '01ARZ3NDEKTSV4RRFFQ69G5F05',
        effectType: 'triggerSet',
      }),
    ).toEqual({
      entityType: 'Scene',
      entityId: '01ARZ3NDEKTSV4RRFFQ69G5F05',
      effectType: 'triggerSet',
      itemId: null,
      triggerName: null,
    });
    expect(
      CreateGalleryDataSchema.parse({
        mediaType: 'image',
        mimeType: 'image/png',
        fileName: 'nyx.png',
        hash: 'a'.repeat(32),
        sizeBytes: 0,
      }),
    ).toMatchObject({ isFavorite: false, title: null, extraNotes: null, sourceUrl: null });
  });

  it('accepts document and link gallery rows and only stores http(s) URLs', () => {
    expect(galleryHasFile('document')).toBe(true);
    expect(galleryHasFile('link')).toBe(false);
    expect(normalizeGalleryLink(' https://notes.example/lore ')).toBe('https://notes.example/lore');
    expect(normalizeGalleryLink('javascript:alert(1)')).toBeNull();
    expect(normalizeGalleryLink('ftp://files.example/doc')).toBeNull();
    expect(
      CreateGalleryDataSchema.parse({
        mediaType: 'link',
        mimeType: 'text/uri-list',
        fileName: 'notes.example',
        hash: 'b'.repeat(32),
        sizeBytes: 0,
        sourceUrl: 'https://notes.example/lore',
      }),
    ).toMatchObject({ mediaType: 'link', sourceUrl: 'https://notes.example/lore' });
  });

  it('maps supported media types and rejects malformed blob status requests', () => {
    expect(isSupportedMediaMimeType('IMAGE/PNG')).toBe(true);
    expect(isSupportedMediaMimeType('application/pdf')).toBe(true);
    expect(isSupportedMediaMimeType(null)).toBe(false);
    expect(mediaTypeForMimeType('audio/mpeg')).toBe('audio');
    expect(mediaTypeForMimeType('application/pdf')).toBe('document');
    expect(mediaTypeForMimeType('application/zip')).toBeNull();
    expect(extensionForMimeType('video/quicktime')).toBe('mov');
    expect(extensionForMimeType(undefined)).toBe('bin');
    expect(isSupportedMediaMimeType('video/x-matroska')).toBe(true);
    expect(mediaTypeForMimeType('video/x-matroska')).toBe('video');
    expect(extensionForMimeType('video/x-matroska')).toBe('mkv');
    expect(MediaBlobStatusRequestSchema.parse({ hashes: ['a'.repeat(32)] })).toEqual({
      hashes: ['a'.repeat(32)],
    });
    expect(MediaBlobStatusResponseSchema.parse({ present: ['a'], missing: ['b'] })).toEqual({
      present: ['a'],
      missing: ['b'],
    });
    expect(() => MediaBlobStatusRequestSchema.parse({ hashes: ['INVALID'] })).toThrow();
  });
});
