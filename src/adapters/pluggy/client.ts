import { BankSourceError, type BankSourceFailure } from "../../domain/bank.ts";
import { JsonObject } from "./json.ts";

const BASE_URL = "https://api.pluggy.ai";
const TIMEOUT_MS = 30_000;
/** A chave vale 2 horas. A folga evita que ela vença no meio de uma leitura. */
const KEY_LIFETIME_MS = 110 * 60 * 1000;
/** 100 mil lançamentos por conta. Passar disso é defeito de paginação, não histórico de uma pessoa. */
const MAX_PAGES = 200;

const FAILURES: Record<number, [BankSourceFailure, string]> = {
  401: ["unauthorized", "A Pluggy recusou as chaves de acesso."],
  403: ["unauthorized", "A Pluggy recusou as chaves de acesso."],
  404: ["not_found", "A Pluggy não encontrou o que foi pedido."],
  429: ["rate_limited", "A Pluggy pediu para esperar antes de novas leituras."],
};

export type PluggyCredentials = { clientId: string; clientSecret: string };

/** Fala HTTP com a Pluggy: chave, tempo limite, páginas e erros. Não conhece o formato dos dados. */
export class PluggyClient {
  readonly #credentials: PluggyCredentials;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #key: { value: Promise<string>; expiresAt: number } | null = null;

  constructor(credentials: PluggyCredentials, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
    this.#credentials = credentials;
    this.#fetch = fetcher;
    this.#now = now;
  }

  async get(path: string, query: Record<string, string> = {}): Promise<JsonObject> {
    const key = this.#currentKey();
    const response = await this.#send(path, query, await key.value);
    if (response.status !== 401 && response.status !== 403) return read(response);

    // A Pluggy pode invalidar a chave antes da hora. Uma nova tentativa basta: se falhar, o acesso é que está errado.
    await response.body?.cancel();
    if (this.#key === key) this.#key = null;
    return read(await this.#send(path, query, await this.#currentKey().value));
  }

  /** Lista paginada por número. */
  async pages(path: string, query: Record<string, string>): Promise<JsonObject[]> {
    const results: JsonObject[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.get(path, { ...query, page: String(page) });
      results.push(...body.objects("results"));
      if (page >= (body.optionalNumber("totalPages") ?? 1)) return results;
    }
    throw endless();
  }

  /** Lista paginada por cursor, usada nas rotas `/v2`. */
  async cursor(path: string, query: Record<string, string>): Promise<JsonObject[]> {
    const results: JsonObject[] = [];
    let after: string | null = null;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body: JsonObject = await this.get(path, after === null ? query : { ...query, after });
      results.push(...body.objects("results"));
      const next = body.optionalText("next");
      if (next === null) return results;
      // `next` é a query pronta da próxima página. Só o cursor é aproveitado: a resposta não escolhe o endereço.
      const cursor: string | null = new URLSearchParams(next.slice(next.indexOf("?") + 1)).get("after");
      if (!cursor || cursor === after) throw endless();
      after = cursor;
    }
    throw endless();
  }

  /** Leituras ao mesmo tempo dividem o mesmo pedido de chave. */
  #currentKey() {
    if (this.#key && this.#now() < this.#key.expiresAt) return this.#key;
    const key = { value: this.#authenticate(), expiresAt: this.#now() + KEY_LIFETIME_MS };
    this.#key = key;
    key.value.catch(() => {
      // Quem pediu a chave recebe o erro. Aqui só se evita guardar uma falha por quase duas horas.
      if (this.#key === key) this.#key = null;
    });
    return key;
  }

  async #authenticate(): Promise<string> {
    const response = await this.#request("/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(this.#credentials),
    });
    return (await read(response)).text("apiKey");
  }

  #send(path: string, query: Record<string, string>, apiKey: string): Promise<Response> {
    return this.#request(`${path}?${new URLSearchParams(query)}`, { headers: { "x-api-key": apiKey } });
  }

  async #request(path: string, init: RequestInit): Promise<Response> {
    try {
      // Um redirecionamento levaria a chave para outro endereço.
      const options: RequestInit = { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) };
      return await this.#fetch(BASE_URL + path, options);
    } catch {
      // O erro original cita o endereço, que tem identificadores do usuário.
      throw new BankSourceError("unavailable", "Não foi possível falar com a Pluggy.");
    }
  }
}

const endless = () => new BankSourceError("invalid_response", "A paginação da Pluggy não terminou.");

async function read(response: Response): Promise<JsonObject> {
  if (!response.ok) {
    await response.body?.cancel();
    const [reason, message] = FAILURES[response.status] ?? [
      "unavailable",
      `A Pluggy respondeu ${response.status}.`,
    ];
    throw new BankSourceError(reason, message);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new BankSourceError("unavailable", "A resposta da Pluggy chegou incompleta.");
  }
  return new JsonObject(body);
}
