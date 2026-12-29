import { BankSourceError } from "../../domain/bank.ts";

const invalid = (field: string) =>
  new BankSourceError("invalid_response", `A Pluggy devolveu o campo "${field}" fora do formato esperado.`);

/**
 * Lê uma resposta que ainda não foi validada. O erro cita só o nome do campo, nunca o valor.
 * Campo desconhecido é ignorado: a Pluggy avisa que acrescenta campos sem mudar de versão.
 */
export class JsonObject {
  readonly #fields: Record<string, unknown>;

  constructor(value: unknown, field = "resposta") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(field);
    this.#fields = value as Record<string, unknown>;
  }

  optionalText(field: string): string | null {
    const value = this.#fields[field] ?? null;
    if (value !== null && typeof value !== "string") throw invalid(field);
    return value;
  }

  text(field: string): string {
    return this.optionalText(field) ?? this.#missing(field);
  }

  optionalNumber(field: string): number | null {
    const value = this.#fields[field] ?? null;
    if (value !== null && (typeof value !== "number" || !Number.isFinite(value))) throw invalid(field);
    return value;
  }

  number(field: string): number {
    return this.optionalNumber(field) ?? this.#missing(field);
  }

  optionalObject(field: string): JsonObject | null {
    const value = this.#fields[field] ?? null;
    return value === null ? null : new JsonObject(value, field);
  }

  objects(field: string): JsonObject[] {
    const value = this.#fields[field];
    if (!Array.isArray(value)) throw invalid(field);
    return value.map((item) => new JsonObject(item, field));
  }

  /** Um dos textos de `options`, traduzido para o valor correspondente. */
  oneOf<T>(field: string, options: Record<string, T>): T {
    const value = this.text(field);
    const option = Object.hasOwn(options, value) ? options[value] : undefined;
    if (option === undefined) throw invalid(field);
    return option;
  }

  #missing(field: string): never {
    throw invalid(field);
  }
}

/** A Pluggy manda dinheiro como número quebrado. Este é o único lugar que o converte. */
export function toCents(value: number, field: string): number {
  const cents = Math.round(value * 100);
  if (!Number.isSafeInteger(cents)) throw invalid(field);
  // Math.round(-0.001 * 100) é -0, que não é igual a 0 em comparação estrita de testes e de banco.
  return cents === 0 ? 0 : cents;
}

const brasiliaDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Dia, em Brasília, de um instante que chega em UTC. Compra às 23h de Brasília já é o dia seguinte em UTC. */
export function dayOfInstant(value: string, field: string): string {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) throw invalid(field);
  return brasiliaDay.format(instant);
}

/** Dia sem hora, que a Pluggy manda como meia-noite em UTC. Converter o fuso o levaria para a véspera. */
export function calendarDay(value: string, field: string): string {
  const day = value.slice(0, 10);
  // `Date` leva 2026-02-31 para março e aceita o ano 0000. O PostgreSQL recusa os dois, e a leitura toda pararia.
  const exists = new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) === day && !day.startsWith("0000");
  if (!exists) throw invalid(field);
  return day;
}
