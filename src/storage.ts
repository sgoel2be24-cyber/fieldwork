import {
  initialState,
  stateSchema,
  emptyConnection,
  type AppState,
  type Connection,
} from './model';
export const inExtension = () => typeof chrome !== 'undefined' && !!chrome.runtime?.id;
export async function readLocal<T>(key: string, fallback: T): Promise<T> {
  if (inExtension())
    return ((await chrome.storage.local.get(key))[key] as T | undefined) ?? fallback;
  const value = localStorage.getItem(`fieldwork:${key}`);
  return value ? JSON.parse(value) : fallback;
}
export async function writeLocal(key: string, value: unknown) {
  if (inExtension()) await chrome.storage.local.set({ [key]: value });
  else {
    localStorage.setItem(`fieldwork:${key}`, JSON.stringify(value));
    window.dispatchEvent(new Event('fieldwork-change'));
  }
}
export async function getState(): Promise<AppState> {
  const raw = await readLocal('state', null);
  if (!raw) return initialState();
  const parsed = stateSchema.safeParse(raw);
  if (!parsed.success)
    throw new Error(
      'Saved data could not be read. Export your data before resetting this installation.',
    );
  return parsed.data;
}
let chain: Promise<unknown> = Promise.resolve();
export function mutate(update: (state: AppState) => void | Promise<void>) {
  const task = chain.then(async () => {
    const state = await getState();
    await update(state);
    state.updatedAt = new Date().toISOString();
    stateSchema.parse(state);
    await writeLocal('state', state);
    return state;
  });
  chain = task.catch(() => {});
  return task;
}
export const getConnection = () => readLocal<Connection>('connection', emptyConnection);
export function subscribe(callback: () => void) {
  if (inExtension()) {
    const listener = () => callback();
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }
  window.addEventListener('fieldwork-change', callback);
  return () => window.removeEventListener('fieldwork-change', callback);
}
