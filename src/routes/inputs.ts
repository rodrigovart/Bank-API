/** O formato do que chega nas rotas. */
export const MAX_CENTS = 100_000_000_000;

/** O formato `uuid` do validador também aceita `urn:uuid:…`, que o PostgreSQL recusa. */
export const uuid = {
  type: "string",
  pattern: "^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$",
} as const;
/** `date` aceita o ano 0000, que o PostgreSQL não tem. */
export const day = { type: "string", format: "date", pattern: "^(?!0000)" } as const;
export const month = {
  type: "string",
  pattern: "^(?!0000)\\d{4}-(0[1-9]|1[0-2])$",
  description: "Em `AAAA-MM`.",
} as const;
/** As de fábrica têm nome, como `rent`. As da pessoa, um UUID. */
export const categoryId = { type: "string", pattern: "^[0-9a-zA-Z-]{1,40}$" } as const;
/** `null` é dinheiro vivo. */
export const accountId = { ...uuid, type: ["string", "null"] } as const;
export const cents = { type: "integer", minimum: 1, maximum: MAX_CENTS } as const;
/** O tamanho de verdade é conferido no domínio, que conta letras e responde com uma frase. */
export const name = { type: "string", maxLength: 500 } as const;
/** Precisa ter algo além de espaço. O caractere nulo, o PostgreSQL recusa. */
export const searchText = {
  type: "string",
  maxLength: 100,
  pattern: "^[^\\u0000]*[^\\s\\u0000][^\\u0000]*$",
  description: "Procura no nome do lançamento e no da categoria do gasto.",
} as const;
export const flag = { type: "boolean" } as const;

/** O PostgreSQL devolve o UUID em minúsculas, e o iPhone o manda em maiúsculas: sem isto, repetir o pedido parece outro. */
export const withLowercaseIds = <T extends { categoryId: string; accountId: string | null }>(
  fields: T,
): T => ({
  ...fields,
  categoryId: fields.categoryId.toLowerCase(),
  accountId: fields.accountId?.toLowerCase() ?? null,
});

/** Todo campo é obrigatório: um esquecido não pode virar um valor padrão sem ninguém ver. */
export const body = <P extends Record<string, object>>(properties: P) => ({
  type: "object",
  required: Object.keys(properties),
  properties,
});
