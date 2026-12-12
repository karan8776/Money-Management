import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';

import type { Store } from '@/db/store';
import { DEVICE } from '@/repos/setup';

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ store, children }: { store: Store; children: ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

/** Re-runs `fn` whenever the database changes (any write through the Store). */
export function useQuery<T>(fn: (store: Store) => T, deps: unknown[] = []): T {
  const store = useStore();
  const version = useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  // Dynamic deps are intentional: callers pass the inputs their query depends on.
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/use-memo
  return useMemo(() => fn(store), [store, version, ...deps]);
}

export function useHideAmounts(): boolean {
  return useQuery((s) => s.getDevice(DEVICE.hideAmounts) === '1');
}
