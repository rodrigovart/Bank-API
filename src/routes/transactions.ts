import type { FastifyInstance } from "fastify";
import type { NewTransaction, TransactionChoices, TransactionEdit } from "../domain/choices.ts";
import { accountId, body, categoryId, cents, day, flag, name, uuid } from "./inputs.ts";
import { failures, protectedRoute, transactionResponse, writeResponses } from "./schemas.ts";

const params = body({ id: uuid });

/** Um lançamento. A lista de um período está em `banks.ts`. */
export function transactionRoutes(app: FastifyInstance, transactions: TransactionChoices): void {
  app.get<{ Params: { id: string } }>(
    "/v1/transactions/:id",
    {
      schema: {
        ...protectedRoute,
        summary: "Um lançamento",
        params,
        response: { 200: transactionResponse, ...failures },
      },
    },
    async ({ params }, reply) =>
      (await transactions.find(params.id)) ??
      reply.code(404).send({ error: "Esse lançamento não existe mais." }),
  );

  app.post<{ Body: NewTransaction }>(
    "/v1/transactions",
    {
      schema: {
        ...protectedRoute,
        summary: "Lança à mão. Repetir com o mesmo `id` não lança de novo",
        body: body({
          id: uuid,
          description: name,
          amountCents: cents,
          direction: { type: "string", enum: ["in", "out"] },
          categoryId,
          accountId,
          day,
          repeatsMonthly: flag,
        }),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      const { categoryId } = request.body;
      await transactions.add({ ...request.body, categoryId: categoryId.toLowerCase() });
      return reply.code(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: TransactionEdit }>(
    "/v1/transactions/:id/choices",
    {
      schema: {
        ...protectedRoute,
        summary: "Muda a categoria, se entra nas somas e a regra do lugar",
        params,
        body: body({
          categoryId,
          countsInTotals: flag,
          placeRule: { type: "string", enum: ["keep", "set", "remove"] },
        }),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      const { categoryId } = request.body;
      await transactions.update(request.params.id, { ...request.body, categoryId: categoryId.toLowerCase() });
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/v1/transactions/:id",
    {
      schema: {
        ...protectedRoute,
        summary: "Apaga o que foi lançado à mão",
        params,
        response: writeResponses,
      },
    },
    async ({ params }, reply) => {
      await transactions.delete(params.id);
      return reply.code(204).send();
    },
  );
}
