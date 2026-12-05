import type { EngineName } from './engine-types';

const hiddenSetting: string = import.meta.env.DEV ? '' : import.meta.env.VITE_HIDE_ENGINES ?? '';
const hiddenEngines = new Set(hiddenSetting.split(',').map(name => name.trim().toLowerCase()));

export function showReviewEngine(engine: EngineName) {
  return !hiddenEngines.has(engine);
}
