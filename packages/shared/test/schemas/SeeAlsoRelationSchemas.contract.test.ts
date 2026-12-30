import { describe, expect, it } from 'vitest';
import {
  CreateSeeAlsoRelationDataSchema,
  PartialSeeAlsoRelationSchema,
} from '../../schemas/narrative/SeeAlsoRelationSchemas';

describe('See-Also relation schemas', () => {
  it('accepts distinct endpoints and rejects self-links in create and complete partial forms', () => {
    expect(
      CreateSeeAlsoRelationDataSchema.safeParse({
        entityAType: 'Character',
        entityAId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
        entityBType: 'Location',
        entityBId: '01ARZ3NDEKTSV4RRFFQ69G5F04',
      }).success,
    ).toBe(true);
    expect(
      CreateSeeAlsoRelationDataSchema.safeParse({
        entityAType: 'Character',
        entityAId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
        entityBType: 'Character',
        entityBId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
      }).success,
    ).toBe(false);
    expect(
      PartialSeeAlsoRelationSchema.safeParse({
        entityAType: 'Character',
        entityAId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
        entityBType: 'Character',
        entityBId: '01ARZ3NDEKTSV4RRFFQ69G5F03',
      }).success,
    ).toBe(false);
    expect(PartialSeeAlsoRelationSchema.safeParse({ entityAType: 'Character' }).success).toBe(true);
  });
});
