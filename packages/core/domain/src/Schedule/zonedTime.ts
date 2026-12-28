/** 暦日（タイムゾーン内）。month は 1〜12。 */
export interface LocalDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

const formatter = (timeZone: string): Intl.DateTimeFormat => {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatterCache.set(timeZone, created);
  return created;
};

const partsOf = (instant: Date, timeZone: string) => {
  const parts = formatter(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
};

/** その瞬間における、タイムゾーンの UTC からのずれ（ミリ秒）。 */
const offsetMs = (instant: Date, timeZone: string): number => {
  const p = partsOf(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
};

/** タイムゾーン内の暦日と時刻 `HH:mm` を、UTC の瞬間にする（夏時間の切り替えを考慮）。 */
export const zonedTimeToUtc = (date: LocalDate, time: string, timeZone: string): Date => {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  const guess = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  const first = offsetMs(new Date(guess), timeZone);
  const candidate = guess - first;
  const second = offsetMs(new Date(candidate), timeZone);
  return new Date(second === first ? candidate : guess - second);
};

/** UTC の瞬間を、タイムゾーン内の暦日と ISO 曜日（1=月〜7=日）にする。 */
export const localDateOf = (
  instant: Date,
  timeZone: string,
): LocalDate & { readonly weekday: number } => {
  const p = partsOf(instant, timeZone);
  const utcDay = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { year: p.year, month: p.month, day: p.day, weekday: utcDay === 0 ? 7 : utcDay };
};

/** 暦日を `days` 日ずらす（タイムゾーンに依存しない暦の計算）。 */
export const addDays = (
  date: LocalDate,
  days: number,
): LocalDate & { readonly weekday: number } => {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  const utcDay = shifted.getUTCDay();
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: utcDay === 0 ? 7 : utcDay,
  };
};

export const formatLocalDate = (date: LocalDate): string =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
