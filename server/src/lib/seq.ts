/* The array methods for steps that wait, such as asking the database. One element at a time and in order, as the plain ones do. */
export type MaybePromise<T> = T | Promise<T>;
type Step<T, R> = (value: T, index: number) => MaybePromise<R>;

export async function mapSeq<T, R>(list: readonly T[], fn: Step<T, R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i++) out.push(await fn(list[i]!, i));
  return out;
}
export async function flatMapSeq<T, R>(list: readonly T[], fn: Step<T, R | readonly R[]>): Promise<R[]> {
  return (await mapSeq(list, fn)).flat() as R[];
}
export async function filterSeq<T>(list: readonly T[], fn: Step<T, unknown>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < list.length; i++) if (await fn(list[i]!, i)) out.push(list[i]!);
  return out;
}
export async function eachSeq<T>(list: readonly T[], fn: Step<T, unknown>): Promise<void> {
  for (let i = 0; i < list.length; i++) await fn(list[i]!, i);
}
export async function findIndexSeq<T>(list: readonly T[], fn: Step<T, unknown>): Promise<number> {
  for (let i = 0; i < list.length; i++) if (await fn(list[i]!, i)) return i;
  return -1;
}
export async function findSeq<T>(list: readonly T[], fn: Step<T, unknown>): Promise<T | undefined> {
  return list[await findIndexSeq(list, fn)];
}
export async function someSeq<T>(list: readonly T[], fn: Step<T, unknown>): Promise<boolean> {
  return (await findIndexSeq(list, fn)) !== -1;
}
export async function everySeq<T>(list: readonly T[], fn: Step<T, unknown>): Promise<boolean> {
  return !(await someSeq(list, async (v, i) => !(await fn(v, i))));
}
