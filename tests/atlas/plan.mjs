export function requestedStates(manifest, only) {
  const byId = new Map(manifest.states.map((state) => [state.id, state]));
  const ids =
    only === undefined ? [...byId.keys()] : [...new Set(only.split(","))];
  return {
    states: ids.flatMap((id) => (byId.has(id) ? [byId.get(id)] : [])),
    unknown: ids
      .filter((id) => !byId.has(id))
      .map((id) => ({ id, reason: "unknown state" })),
  };
}

export function imagesOf(state) {
  return [
    [state.viewport, state.image],
    ...(state.phone ? [["phone", state.phone.image]] : []),
  ];
}

const retriesPerState = 2;

// Group the first attempt by scenario so related states can share setup.
// Every failed image is retried up to twice on its own with fresh D1 and a new
// context, because a briefly slow local app can time out the same screen twice.
export async function captureStates(states, scenarios, attempt) {
  const byViewport = new Map();
  for (const state of states) {
    for (const [viewport, image] of imagesOf(state)) {
      if (!byViewport.has(viewport)) byViewport.set(viewport, new Map());
      byViewport.get(viewport).set(state.id, image);
    }
  }
  const failures = new Map();
  for (const [viewport, images] of byViewport) {
    for (const scenario of scenarios) {
      const wanted = [...images].filter(([id]) =>
        Object.hasOwn(scenario.steps, id)
      );
      if (!wanted.length) continue;
      const failed = await attempt(scenario, viewport, new Map(wanted));
      for (const [id] of failed) {
        let reason;
        for (let retry = 0; retry < retriesPerState; retry++) {
          const again = await attempt(
            scenario,
            viewport,
            new Map([[id, images.get(id)]])
          );
          reason = again.get(id);
          if (!again.has(id)) break;
        }
        if (reason !== undefined && !failures.has(id))
          failures.set(id, `${viewport}: ${reason}`);
      }
    }
  }
  return failures;
}
