/** Settings live in localStorage; every window shares it and hears changes through the `storage` event. */
export function loadCfg<T extends object>(key: string, defaults: T): T {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return { ...defaults };
  }
}

export function saveCfg(key: string, value: object) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {} // a full or blocked store just means the change isn't remembered
}
