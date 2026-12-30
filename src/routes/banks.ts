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
const pageSize = { type: "integer", minimum: 1, maximum: MAX_PAGE } as const;

type TransactionQuery = {
  from: string;
  to: string;
  accountId?: string;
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
            after: { type: "string", maxLength: 100, description: "O `next` da página anterior." },
            limit: { ...pageSize, default: MAX_PAGE },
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
      return { transactions, next: next && cursorOf(next) };
    },
  );

  app.post<{ Body: { text: string; limit: number } }>(
    "/v1/transactions/search",
    {
      schema: {
        ...protectedRoute,
        // O que a pessoa procura diz muito sobre ela, e o endereço de uma chamada fica nos logs.
        summary: "Procura em todo o histórico. Só lê: é `POST` para o texto não ir no endereço",
        body: body({ text: searchText, limit: pageSize }),
        response: { 200: transactionsResponse, 400: failures[400], 401: failures[401] },
      },
    },
    async (request) => {
      const { text, limit } = request.body;
      const everything = { from: "0001-01-01", to: "9999-12-31", accountId: null, text };
      const { transactions, next } = await reader.transactions(everything, null, limit);
      return { transactions, next: next && cursorOf(next) };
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

const cursorOf = ({ day, id }: TransactionCursor): string => `${day}_${id}`;

function parseCursor(text: string): TransactionCursor | null {
  const parts = /^(\d{4}-\d{2}-\d{2})_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text);
  const [, day, id] = parts ?? [];
  // `2026-02-31` e o ano 0000 passam pelo formato e fariam o banco de dados falhar.
  if (!day || !id || day.startsWith("0000") || new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day)
    return null;
  return { day, id };
}
