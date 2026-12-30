import type { Day, Month } from "./bank.ts";

const brasilia = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** O servidor pode rodar em qualquer fuso. O dia de quem usa é o de Brasília. */
export const dayIn = (instant: Date): Day => brasilia.format(instant);

export const monthOf = (day: Day): Month => day.slice(0, 7);

export function previousMonth(month: Month): Month {
  const [year = 0, number = 0] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
}

export const daysBetween = (a: Day, b: Day): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
