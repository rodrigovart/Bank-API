const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

/** Os nomes pelos quais só a própria máquina se alcança. */
export const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1"];

export type Config = {
  host: string;
  port: number;
  logLevel: (typeof LOG_LEVELS)[number];
  /** Chave que o Bank-BFF apresenta em toda chamada. */
  serviceKey: string;
  /** Liga a página `/docs`, que abre sem chave. */
  docs: boolean;
};

/** Lê o ambiente uma vez, na partida: configuração errada derruba o servidor antes da primeira requisição. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // Só a própria máquina, por padrão. Abrir para a rede é uma escolha de quem publica.
  const host = env.HOST || "127.0.0.1";

  const rawPort = env.PORT || "3001";
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port > 65535) {
    throw new Error("PORT precisa ser um número de 0 a 65535.");
  }

  const rawLevel = env.LOG_LEVEL || "info";
  const logLevel = LOG_LEVELS.find((level) => level === rawLevel);
  if (!logLevel) {
    throw new Error(`LOG_LEVEL precisa ser um destes: ${LOG_LEVELS.join(", ")}.`);
  }

  const serviceKey = env.SERVICE_KEY ?? "";
  if (serviceKey.length < 32) {
    throw new Error("SERVICE_KEY precisa ter pelo menos 32 caracteres. Gere uma com: openssl rand -hex 32");
  }

  const docs = env.DOCS === "true";
  // Aberta para a rede, a página daria o mapa da API a qualquer um.
  if (docs && !LOCAL_HOSTS.includes(host)) {
    throw new Error("DOCS só pode ser ligado quando HOST é a própria máquina.");
  }

  return { host, port, logLevel, serviceKey, docs };
}

export function loadDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const url = env.DATABASE_URL ?? "";
  if (!/^postgres(ql)?:\/\//.test(url))
    throw new Error("DATABASE_URL precisa ser um endereço postgresql://.");
  return url;
}

export type PluggyConfig = {
  credentials: { clientId: string; clientSecret: string };
  /** `itemId` de cada banco, pelo nome curto. A Pluggy chama todas as conexões pessoais de "MeuPluggy". */
  itemIds: ReadonlyMap<string, string>;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Lê o acesso à Pluggy. Os erros dizem o que corrigir sem repetir o que estava escrito. */
export function loadPluggyConfig(env: NodeJS.ProcessEnv): PluggyConfig {
  const clientId = env.PLUGGY_CLIENT_ID;
  const clientSecret = env.PLUGGY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET.");
  }

  const itemIds = new Map<string, string>();
  for (const [index, entry] of (env.PLUGGY_ITEM_IDS ?? "").split(",").entries()) {
    const [bank = "", itemId = "", ...rest] = entry.split(":").map((part) => part.trim());
    if (!/^[a-z0-9-]+$/.test(bank) || !UUID.test(itemId) || rest.length > 0) {
      throw new Error(`PLUGGY_ITEM_IDS: o item ${index + 1} precisa ter o formato banco:itemId.`);
    }
    if (itemIds.has(bank)) throw new Error(`PLUGGY_ITEM_IDS: o item ${index + 1} repete um banco.`);
    itemIds.set(bank, itemId);
  }

  return { credentials: { clientId, clientSecret }, itemIds };
}
