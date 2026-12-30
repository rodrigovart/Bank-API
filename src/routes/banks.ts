import type { FastifyInstance } from "fastify";
import type { BankReader, TransactionCursor } from "../domain/store.ts";
import { body, day, month, searchText, uuid } from "./inputs.ts";
import {
  banksResponse,
  billsResponse,
  failures,
  monthsResponse,
  protectedRoute,
  totalsResponse,
  transactionsResponse,
} from "./schemas.ts";

const MAX_PAGE = 500;

type TransactionQuery = {
  from: string;
  to: string;
  accountId?: string;
  text?: string;
  after?: string;
  limit: number;
};

export function bankRoutes(app: FastifyInstance, reader: BankReader): void {
  app.get(
    "/v1/banks",
    {
      schema: {
        ...protectedRoute,
        summary: "Bancos, contas e cartões",
        response: { 200: banksResponse, 401: failures[401] },
      },
    },
    async () => ({
      banks: await reader.banks(),
    }),
  );

  app.get<{ Querystring: TransactionQuery }>(
    "/v1/transactions",
    {
      schema: {
        ...protectedRoute,
        summary: "Lançamentos de um período",
        response: { 200: transactionsResponse, 400: failures[400], 401: failures[401] },
        querystring: {
          type: "object",
          required: ["from", "to"],
          properties: {
            from: day,
            to: day,
            accountId: uuid,
            text: searchText,
            after: { type: "string", maxLength: 100, description: "O `next` da página anterior." },
            limit: { type: "integer", minimum: 1, maximum: MAX_PAGE, default: MAX_PAGE },
          },
        },
      },
    },
    async ({ query }, reply) => {
      const after = query.after === undefined ? null : parseCursor(query.after);
      if (query.after !== undefined && after === null)
        return reply.code(400).send({ error: "Cursor inválido." });
      const { from, to, accountId = null, text, limit } = query;
      const { transactions, next } = await reader.transactions({ from, to, accountId, text }, after, limit);
      return { transactions, next: next && `${next.day}_${next.id}` };
    },
  );

  app.get(
    "/v1/months",
    {
      schema: {
        ...protectedRoute,
        summary: "Meses com lançamento",
        response: { 200: monthsResponse, 401: failures[401] },
      },
    },
    async () => ({ months: await reader.months() }),
  );

  app.get<{ Querystring: { from: string; to: string } }>(
    "/v1/totals",
    {
      schema: {
        ...protectedRoute,
        summary: "Somas por mês, com o primeiro e o último incluídos",
        querystring: body({ from: month, to: month }),
        response: { 200: totalsResponse, 400: failures[400], 401: failures[401] },
      },
    },
    async ({ query }) => ({ totals: await reader.totals(query.from, query.to) }),
  );

  app.get<{ Params: { cardId: string } }>(
    "/v1/cards/:cardId/bills",
    {
      schema: {
        ...protectedRoute,
        summary: "Faturas de um cartão",
        params: { type: "object", required: ["cardId"], properties: { cardId: uuid } },
        response: { 200: billsResponse, ...failures },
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
  // `2026-02-31` e o ano 0000 passam pelo formato e fariam o banco de dados falhar.
  if (!day || !id || day.startsWith("0000") || new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day)
    return null;
  return { day, id };
}
