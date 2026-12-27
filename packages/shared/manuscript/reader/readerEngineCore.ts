/**
 * The single source of the branching reading rules: whether a check matches, whether a choice is
 * available, what effects do, and what entering a scene records.
 *
 * State is plain serializable data (visits by scene id, inventory and triggers as lists), so a
 * save is just JSON and the same core can run inside the published reader page. The typed
 * simulation in `storySimulation.ts` adapts its Map/Set state onto this core, and
 * `scripts/generate-reader-engine.ts` transpiles `createReaderEngine` into the ES5 string the
 * self-contained published HTML ships (`readerEngineSource.ts`, generated - never edit it by
 * hand). `readerEngine.test.ts` runs the string and the typed simulation over the same states
 * and compares them, so the two readings cannot drift apart unnoticed.
 *
 * Keep the bodies of `createReaderEngine` plain JavaScript: no imports, no template literals, no
 * TypeScript-only runtime syntax. The generator fails loudly when that stops holding.
 */
export interface ReaderEngineState {
  visits: Record<string, number>;
  inventory: string[];
  triggers: string[];
}

export interface ReaderEngineCheck {
  mode: string;
  type: string;
  sceneId?: string | null;
  minVisits?: number | null;
  itemId?: string | null;
  itemPresence?: string | null;
  triggerName?: string | null;
  triggerState?: string | null;
}

export interface ReaderEngineGroup {
  combinator: string;
  checks: ReaderEngineCheck[];
}

export interface ReaderEngineEffect {
  effectType: string;
  itemId?: string | null;
  triggerName?: string | null;
}

export function createReaderEngine() {
  function emptyState(): ReaderEngineState {
    return { visits: {}, inventory: [], triggers: [] };
  }
  function copyState(state: ReaderEngineState): ReaderEngineState {
    var visits: Record<string, number> = {};
    for (var id in state.visits) visits[id] = state.visits[id];
    return { visits: visits, inventory: state.inventory.slice(), triggers: state.triggers.slice() };
  }
  function has(list: string[], value: string): boolean {
    return list.indexOf(value) !== -1;
  }
  function without(list: string[], value: string): string[] {
    return list.filter(function (entry: string) {
      return entry !== value;
    });
  }
  function matches(check: ReaderEngineCheck, state: ReaderEngineState): boolean {
    if (check.type === 'sceneCount') {
      return (
        Boolean(check.sceneId) &&
        (state.visits[check.sceneId as string] || 0) >=
          (check.minVisits == null ? 1 : check.minVisits)
      );
    }
    if (check.type === 'inventory') {
      return (
        Boolean(check.itemId) &&
        (check.itemPresence === 'lacks'
          ? !has(state.inventory, check.itemId as string)
          : has(state.inventory, check.itemId as string))
      );
    }
    return (
      Boolean(check.triggerName) &&
      (check.triggerState === 'unset'
        ? !has(state.triggers, check.triggerName as string)
        : has(state.triggers, check.triggerName as string))
    );
  }
  function passes(check: ReaderEngineCheck, state: ReaderEngineState): boolean {
    return check.mode === 'block' ? !matches(check, state) : matches(check, state);
  }
  // groups: the choice's groups, each { combinator, checks }. No group at all is an open choice.
  function isAvailable(groups: ReaderEngineGroup[], state: ReaderEngineState): boolean {
    return groups.every(function (group: ReaderEngineGroup) {
      var results = group.checks.map(function (check: ReaderEngineCheck) {
        return passes(check, state);
      });
      return group.combinator === 'OR'
        ? results.some(function (ok: boolean) {
            return ok;
          })
        : results.every(function (ok: boolean) {
            return ok;
          });
    });
  }
  function applyEffects(
    state: ReaderEngineState,
    effects: ReaderEngineEffect[],
  ): ReaderEngineState {
    var next = copyState(state);
    effects.forEach(function (effect: ReaderEngineEffect) {
      if (effect.effectType === 'itemGrant' && effect.itemId && !has(next.inventory, effect.itemId))
        next.inventory.push(effect.itemId);
      if (effect.effectType === 'itemTake' && effect.itemId)
        next.inventory = without(next.inventory, effect.itemId);
      if (
        effect.effectType === 'triggerSet' &&
        effect.triggerName &&
        !has(next.triggers, effect.triggerName)
      )
        next.triggers.push(effect.triggerName);
      if (effect.effectType === 'triggerUnset' && effect.triggerName)
        next.triggers = without(next.triggers, effect.triggerName);
    });
    return next;
  }
  // The scene's own effects first, then the visit is counted.
  function enterScene(
    state: ReaderEngineState,
    sceneId: string,
    effects: ReaderEngineEffect[],
  ): ReaderEngineState {
    var next = applyEffects(state, effects);
    next.visits[sceneId] = (next.visits[sceneId] || 0) + 1;
    return next;
  }
  return {
    emptyState: emptyState,
    matches: matches,
    isAvailable: isAvailable,
    applyEffects: applyEffects,
    enterScene: enterScene,
  };
}
