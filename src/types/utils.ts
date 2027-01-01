/** Preserve callable signatures while exposing nested state as read-only. */
export type DeepImmutable<T> =
  T extends (...args: never[]) => unknown ? T :
  T extends ReadonlyMap<infer K, infer V> ? ReadonlyMap<K, DeepImmutable<V>> :
  T extends ReadonlySet<infer V> ? ReadonlySet<DeepImmutable<V>> :
  T extends object ? { readonly [K in keyof T]: DeepImmutable<T[K]> } :
  T;

/** All tuples that contain each member of a union exactly once. */
export type Permutations<T, K = T> = [T] extends [never]
  ? []
  : K extends T ? [K, ...Permutations<Exclude<T, K>>] : never;
