import { describe, expect, it } from 'vitest';
import {
  BoardContentSchema,
  CreateBoardDataSchema,
  generateBoardLocalId,
  remapBoardContent,
  validateBoardContent,
} from '../../../schemas/narrative/BoardSchemas';

const nodeId = '01ABCDEF';
const otherId = '02GHJKMN';

describe('BoardContentSchema', () => {
  it('accepts an empty drawing', () => {
    expect(validateBoardContent({ nodes: [], edges: [] })).toEqual({ nodes: [], edges: [] });
  });

  it('rejects a Board whose drawable envelope exceeds the shared safety domain', () => {
    expect(() =>
      BoardContentSchema.parse({
        nodes: [{ id: nodeId, kind: 'note', x: 100_000, y: 0, title: 'Far', body: null }],
        edges: [],
      }),
    ).toThrow(/spatial canvas envelope/);
  });

  it('defaults a new board to an empty drawing', () => {
    expect(CreateBoardDataSchema.parse({ name: 'Royal family' })).toMatchObject({
      name: 'Royal family',
      description: null,
      content: { nodes: [], edges: [] },
    });
  });

  it('allows two pins of the same entity', () => {
    const content = BoardContentSchema.parse({
      nodes: [
        {
          id: nodeId,
          kind: 'entity',
          x: 0,
          y: 0,
          entityType: 'Character',
          entityId: '01ARZ3NDEKTSV4RRFFQ69G5F06',
          labelAtPin: 'Nyx',
        },
        {
          id: otherId,
          kind: 'entity',
          x: 40,
          y: 10,
          entityType: 'Character',
          entityId: '01ARZ3NDEKTSV4RRFFQ69G5F06',
          labelAtPin: 'Nyx',
        },
      ],
      edges: [],
    });
    expect(content.nodes).toHaveLength(2);
    expect(content.nodes[0]).toMatchObject({ displayMode: 'compact', cardNote: null });
  });

  it('rejects an edge that points at a missing node', () => {
    expect(() =>
      BoardContentSchema.parse({
        nodes: [
          {
            id: nodeId,
            kind: 'note',
            x: 0,
            y: 0,
            title: 'Theme',
            body: null,
          },
        ],
        edges: [{ id: otherId, from: nodeId, to: 'ZZZZZZZZ', directed: false, label: null }],
      }),
    ).toThrow(/not on this board/);
  });

  it('rejects a second connection between the same two pins, in either direction', () => {
    expect(() =>
      BoardContentSchema.parse({
        nodes: [
          { id: nodeId, kind: 'note', x: 0, y: 0, title: 'Theme', body: null },
          { id: otherId, kind: 'note', x: 40, y: 10, title: 'Conflict', body: null },
        ],
        edges: [
          { id: '03PQRSTV', from: nodeId, to: otherId, directed: true, label: null },
          { id: '04UVWXYZ', from: otherId, to: nodeId, directed: false, label: null },
        ],
      }),
    ).toThrow(/only have one connection/);
  });

  it('allocates ids that do not collide with ones already on the board', () => {
    const existing = new Set([nodeId]);
    const next = generateBoardLocalId(existing);
    expect(next).toHaveLength(8);
    expect(existing.has(next)).toBe(false);
  });

  it('rewrites entity pins on clone and leaves note nodes and local ids alone', () => {
    const remapped = remapBoardContent(
      {
        nodes: [
          {
            id: nodeId,
            kind: 'entity',
            x: 1,
            y: 2,
            entityType: 'Scene',
            entityId: '01ARZ3NDEKTSV4RRFFQ69G5F07',
            labelAtPin: 'The dock',
            displayMode: 'summary-and-note',
            cardNote: 'Bring the storm motif forward.',
          },
          { id: otherId, kind: 'note', x: 3, y: 4, title: 'TODO', body: null },
        ],
        edges: [{ id: '03PQRSTV', from: nodeId, to: otherId, directed: true, label: 'leads to' }],
      },
      (id) => (id === '01ARZ3NDEKTSV4RRFFQ69G5F07' ? '01ARZ3NDEKTSV4RRFFQ69G5F08' : id),
    );
    expect(remapped.nodes[0]).toMatchObject({
      id: nodeId,
      entityId: '01ARZ3NDEKTSV4RRFFQ69G5F08',
      displayMode: 'summary-and-note',
      cardNote: 'Bring the storm motif forward.',
    });
    expect(remapped.nodes[1]).toMatchObject({ id: otherId, kind: 'note' });
    expect(remapped.edges[0].from).toBe(nodeId);
  });
});
