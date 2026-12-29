import type { FastifyInstance } from "fastify";
import type { BankReader, TransactionCursor } from "../domain/store.ts";
import { banksResponse, billsResponse, transactionsResponse } from "./schemas.ts";

const MAX_PAGE = 500;
const uuid = { type: "string", format: "uuid" } as const;
const day = { type: "string", format: "date" } as const;

type TransactionQuery = { from: string; to: string; accountId?: string; after?: string; limit: number };

export function bankRoutes(app: FastifyInstance, reader: BankReader): void {
  app.get("/v1/banks", { schema: { response: { 200: banksResponse } } }, async () => ({
    banks: await reader.banks(),
  }));

  app.get<{ Querystring: TransactionQuery }>(
    "/v1/transactions",
    {
      schema: {
        response: { 200: transactionsResponse },
        querystring: {
          type: "object",
          required: ["from", "to"],
          properties: {
            from: day,
            to: day,
            accountId: uuid,
            after: { type: "string", maxLength: 100 },
            limit: { type: "integer", minimum: 1, maximum: MAX_PAGE, default: MAX_PAGE },
          },
        },
      },
    },
    async ({ query }, reply) => {
      const after = query.after === undefined ? null : parseCursor(query.after);
      if (query.after !== undefined && after === null)
        return reply.code(400).send({ error: "Cursor inválido." });
      const { from, to, accountId = null, limit } = query;
      const { transactions, next } = await reader.transactions({ from, to, accountId }, after, limit);
      return { transactions, next: next && `${next.day}_${next.id}` };
    },
  );

  app.get<{ Params: { cardId: string } }>(
    "/v1/cards/:cardId/bills",
    {
      schema: {
        params: { type: "object", required: ["cardId"], properties: { cardId: uuid } },
        response: { 200: billsResponse },
      },
    },
    async ({ params }, reply) => {
      const bills = await reader.bills(params.cardId);
      return bills === null ? reply.code(404).send({ error: "Cartão não encontrado." }) : { bills };
    },
  );
}

function parseCursor(text: string): TransactionCursor | null {
  const parts = /^(\d{4}-\d{2}-\d{2})_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text);
  const [, day, id] = parts ?? [];
  // `2026-02-31` passa pelo formato e faria o banco de dados falhar.
  if (!day || !id || new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day) return null;
  return { day, id };
}
