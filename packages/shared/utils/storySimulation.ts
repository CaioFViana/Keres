import type { Choice } from '../entities/narrative/Choice';
import type { ChoiceCheck } from '../entities/narrative/ChoiceCheck';
import type { ChoiceCheckGroup } from '../entities/narrative/ChoiceCheckGroup';
import type { Effect } from '../entities/narrative/Effect';
import { createReaderEngine, type ReaderEngineState } from '../manuscript/reader/readerEngineCore';

export interface StorySimulationState {
  sceneVisits: ReadonlyMap<string, number>;
  inventory: ReadonlySet<string>;
  triggers: ReadonlySet<string>;
}

export const emptyStorySimulationState = (): StorySimulationState => ({
  sceneVisits: new Map(),
  inventory: new Set(),
  triggers: new Set(),
});

type SimulatedCheck = Pick<
  ChoiceCheck,
  | 'groupId'
  | 'id'
  | 'order'
  | 'mode'
  | 'type'
  | 'sceneId'
  | 'minVisits'
  | 'itemId'
  | 'itemPresence'
  | 'triggerName'
  | 'triggerState'
  | 'isDeleted'
>;

/**
 * The reading rules themselves live once, in `readerEngineCore.ts`, over plain serializable
 * state - the same core the published reader page ships as a generated string. This module is
 * the typed Map/Set face of that core: it converts state at the boundary, and each function's
 * own contract (which groups and checks belong to a choice, which effects count) stays here.
 */
const engine = createReaderEngine();

function toPlainState(state: StorySimulationState): ReaderEngineState {
  return {
    visits: Object.fromEntries(state.sceneVisits),
    inventory: [...state.inventory],
    triggers: [...state.triggers],
  };
}

function fromPlainState(plain: ReaderEngineState): StorySimulationState {
  return {
    sceneVisits: new Map(Object.entries(plain.visits)),
    inventory: new Set(plain.inventory),
    triggers: new Set(plain.triggers),
  };
}

/**
 * Evaluates runtime availability using the same block/enable and AND/OR semantics as analysis.
 * A check's raw condition (`matches` in the core) deliberately ignores `mode`: `block` inverts
 * the answer here, so the condition stays the single reading shared by analysis, route replay
 * and the navigator.
 */
export function evaluateSimulatedChoice(
  choice: Pick<Choice, 'id'>,
  groups: Pick<ChoiceCheckGroup, 'id' | 'choiceId' | 'combinator' | 'isDeleted' | 'order'>[],
  checks: SimulatedCheck[],
  state: StorySimulationState,
) {
  const plain = toPlainState(state);
  const outcomes = groups
    .filter((group) => group.choiceId === choice.id)
    .map((group) => {
      const groupChecks = checks.filter((check) => check.groupId === group.id && !check.isDeleted);
      const results = groupChecks.map((check) => {
        const matched = engine.matches(check, plain);
        return {
          check,
          matched,
          passes: check.mode === 'block' ? !matched : matched,
        };
      });
      return {
        group,
        results,
        passes:
          group.combinator === 'OR'
            ? results.some((result) => result.passes)
            : results.every((result) => result.passes),
      };
    });
  return { available: outcomes.every((outcome) => outcome.passes), outcomes };
}

export function applySimulationEffects(
  state: StorySimulationState,
  effects: Pick<
    Effect,
    'id' | 'entityType' | 'entityId' | 'effectType' | 'itemId' | 'triggerName' | 'isDeleted'
  >[],
): StorySimulationState {
  const plain = engine.applyEffects(
    toPlainState(state),
    effects.filter((effect) => !effect.isDeleted),
  );
  return fromPlainState(plain);
}

/**
 * Enters a scene: applies the scene's effects first, then records the visit. Returns a new
 * state; the input is never mutated, so callers can branch replays from one shared state.
 */
export function enterSimulatedScene(
  state: StorySimulationState,
  sceneId: string,
  effects: Pick<
    Effect,
    'id' | 'entityType' | 'entityId' | 'effectType' | 'itemId' | 'triggerName' | 'isDeleted'
  >[],
): StorySimulationState {
  const next = applySimulationEffects(state, effects);
  const visits = new Map(next.sceneVisits);
  visits.set(sceneId, (visits.get(sceneId) ?? 0) + 1);
  return { ...next, sceneVisits: visits };
}
