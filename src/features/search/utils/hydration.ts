// Ordering rules for AsyncStorage hydration, shared by the search caches.
//
// A slice starts unhydrated at its default. Hydration applies the stored
// value only when the user has not written first: a write that lands before
// hydration completes wins, and the late-arriving stored value is dropped
// (it is stale — the write already persisted the newer value).
//
// Pure and unit-tested; the zustand store applies these transitions inside
// set() updaters so the userTouched check always sees the latest state.

export type HydrationState<T> = {
  value: T;
  hydrated: boolean;
  userTouched: boolean;
};

export function createHydrationState<T>(defaultValue: T): HydrationState<T> {
  return { value: defaultValue, hydrated: false, userTouched: false };
}

export function applyHydratedValue<T>(
  state: HydrationState<T>,
  stored: T | undefined,
): HydrationState<T> {
  if (state.userTouched) {
    return { ...state, hydrated: true };
  }
  return {
    value: stored === undefined ? state.value : stored,
    hydrated: true,
    userTouched: false,
  };
}

export function applyUserValue<T>(
  state: HydrationState<T>,
  value: T,
): HydrationState<T> {
  return { ...state, value, userTouched: true };
}
