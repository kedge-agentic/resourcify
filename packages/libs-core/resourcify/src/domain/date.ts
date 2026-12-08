/** 日期的写法：`YYYY-MM-DD`，且是一个真实存在的日期。写法不对时调用方报错，不当作今天。 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * 记录时刻 `at` 是否不早于 `since`。两者都能解析为时刻时按时刻比较，否则按字符串比较。
 * 按字符串比较会出错：`2026-12-08T08:19:34Z` 排在 `2026-12-08T08:19:34.126Z` 之后，因为 '.' 排在 'Z' 前面。
 */
export function atOrAfter(at: string, since: string): boolean {
  const a = Date.parse(at);
  const b = Date.parse(since);
  return Number.isNaN(a) || Number.isNaN(b) ? at >= since : a >= b;
}
