import {
  applySimulationEffects,
  emptyStorySimulationState,
  enterSimulatedScene,
  evaluateSimulatedChoice,
  type StorySimulationState,
} from '../../utils/storySimulation';
import type { StoryDocument } from './storyDocument';

/**
 * Bridges a compiled story document to the shared story simulation: the
 * document's reading rules (the same shapes the online reader embeds) are
 * adapted to the entity-shaped inputs `storySimulation` reads, with
 * synthetic ids, so the native reader plays by exactly the navigator's rules.
 */

export type StoryDocumentReadingState = {
  visits: Record<string, number>;
  inventory: string[];
  triggers: string[];
};

export function emptyDocumentReadingState(): StoryDocumentReadingState {
  return { visits: {}, inventory: [], triggers: [] };
}

export function toSimulationState(state: StoryDocumentReadingState): StorySimulationState {
  return {
    sceneVisits: new Map(Object.entries(state.visits)),
    inventory: new Set(state.inventory),
    triggers: new Set(state.triggers),
  };
}

export function fromSimulationState(state: StorySimulationState): StoryDocumentReadingState {
  return {
    visits: Object.fromEntries(state.sceneVisits),
    inventory: [...state.inventory],
    triggers: [...state.triggers],
  };
}

type DocumentEffect = StoryDocument['scenes'][number]['effects'][number];

function toSimulatedEffects(
  entityType: 'Scene' | 'Choice',
  entityId: string,
  effects: readonly DocumentEffect[],
) {
  return effects.map((effect, index) => ({
    id: `${entityType}:${entityId}:${index}`,
    entityType,
    entityId,
    effectType: effect.effectType as 'itemGrant',
    itemId: effect.itemId,
    triggerName: effect.triggerName,
    isDeleted: false,
  }));
}

/** Applies raw document effects (scene or choice) to a reading state. */
export function applyDocumentEffects(
  state: StoryDocumentReadingState,
  entityType: 'Scene' | 'Choice',
  entityId: string,
  effects: readonly DocumentEffect[],
): StoryDocumentReadingState {
  return fromSimulationState(
    applySimulationEffects(
      toSimulationState(state),
      toSimulatedEffects(entityType, entityId, effects),
    ),
  );
}

/** Enters a scene: its effects first, then the visit counts. */
export function enterDocumentScene(
  state: StoryDocumentReadingState,
  sceneId: string,
  effects: readonly DocumentEffect[],
): StoryDocumentReadingState {
  return fromSimulationState(
    enterSimulatedScene(
      toSimulationState(state),
      sceneId,
      toSimulatedEffects('Scene', sceneId, effects),
    ),
  );
}

type DocumentCheck = Record<string, string | number | null>;

/** Whether a choice can be taken in this state, by the document's own grouped checks. */
export function documentChoiceAvailable(
  document: StoryDocument,
  choiceId: string,
  state: StoryDocumentReadingState,
): boolean {
  const groups = document.choiceRules[choiceId] ?? [];
  const simulatedGroups = groups.map((group, groupIndex) => ({
    id: `${choiceId}:group:${groupIndex}`,
    choiceId,
    combinator: group.combinator,
    isDeleted: false,
    order: groupIndex,
  }));
  const simulatedChecks = groups.flatMap((group, groupIndex) =>
    group.checks.map((check: DocumentCheck, checkIndex: number) => ({
      groupId: `${choiceId}:group:${groupIndex}`,
      id: `${choiceId}:group:${groupIndex}:check:${checkIndex}`,
      order: checkIndex,
      mode: (check.mode as 'block' | 'enable') ?? 'enable',
      type: (check.type as 'sceneCount' | 'inventory' | 'trigger') ?? 'trigger',
      sceneId: (check.sceneId as string | null) ?? null,
      minVisits: (check.minVisits as number | null) ?? null,
      itemId: (check.itemId as string | null) ?? null,
      itemPresence: (check.itemPresence as 'has' | 'lacks' | null) ?? null,
      triggerName: (check.triggerName as string | null) ?? null,
      triggerState: (check.triggerState as 'set' | 'unset' | null) ?? null,
      isDeleted: false,
    })),
  );
  return evaluateSimulatedChoice(
    { id: choiceId },
    simulatedGroups,
    simulatedChecks,
    toSimulationState(state),
  ).available;
}

/** Replays a saved path (scene ids with the choice taken to reach each) from an empty state. */
export function replayDocumentSteps(
  document: StoryDocument,
  steps: readonly { s: string; c: string | null }[],
): StoryDocumentReadingState | null {
  const scenesById = new Map(document.scenes.map((scene) => [scene.id, scene]));
  let state: StoryDocumentReadingState = emptyDocumentReadingState();
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const scene = step && scenesById.get(step.s);
    if (!step || !scene) return null;
    if (index > 0 && step.c) {
      state = applyDocumentEffects(state, 'Choice', step.c, document.choiceEffects[step.c] ?? []);
    }
    state = enterDocumentScene(state, step.s, scene.effects);
  }
  return state;
}

export { emptyStorySimulationState };
