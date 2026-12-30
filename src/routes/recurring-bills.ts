import type { FastifyInstance } from "fastify";
import type { RecurringBill, RecurringBills } from "../domain/choices.ts";
import { accountId, body, categoryId, cents, flag, month, name, uuid } from "./inputs.ts";
import {
  failures,
  protectedRoute,
  recurringBillsResponse,
  suggestionResponse,
  writeResponses,
} from "./schemas.ts";

const fields = {
  name,
  amountCents: cents,
  amountVaries: flag,
  dayOfMonth: { type: "integer", minimum: 1, maximum: 31 },
  categoryId,
  accountId,
};
const params = body({ id: uuid });

export function recurringBillRoutes(app: FastifyInstance, bills: RecurringBills): void {
  app.get<{ Querystring: { month: string } }>(
    "/v1/recurring-bills",
    {
      schema: {
        ...protectedRoute,
        summary: "Contas fixas, com o que as pagou no mês",
        querystring: body({ month }),
        response: { 200: recurringBillsResponse, 400: failures[400], 401: failures[401] },
      },
    },
    async ({ query }) => ({ bills: await bills.ofMonth(query.month) }),
  );

  app.post<{ Body: RecurringBill }>(
    "/v1/recurring-bills",
    {
      schema: {
        ...protectedRoute,
        summary: "Cria uma conta fixa. Repetir com o mesmo `id` não cria outra",
        body: body({ id: uuid, ...fields }),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      await bills.add(withLowercaseCategory(request.body));
      return reply.code(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: Omit<RecurringBill, "id"> }>(
    "/v1/recurring-bills/:id",
    {
      schema: {
        ...protectedRoute,
        summary: "Muda uma conta fixa",
        params,
        body: body(fields),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      await bills.update(withLowercaseCategory({ ...request.body, id: request.params.id }));
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/v1/recurring-bills/:id",
    {
      schema: {
        ...protectedRoute,
        summary: "Apaga uma conta fixa. Os lançamentos continuam",
        params,
        response: writeResponses,
      },
    },
    async ({ params }, reply) => {
      await bills.delete(params.id);
      return reply.code(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: { isPaid: boolean } }>(
    "/v1/recurring-bills/:id/payment",
    {
      schema: {
        ...protectedRoute,
        summary: "Diz se a conta fixa está paga no mês atual",
        params,
        body: body({ isPaid: flag }),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      await bills.setPaid(request.params.id, request.body.isPaid);
      return reply.code(204).send();
    },
  );

  app.get(
    "/v1/recurring-bills/suggestion",
    {
      schema: {
        ...protectedRoute,
        summary: "Um gasto que se repete e parece uma conta fixa",
        response: { 200: suggestionResponse, 401: failures[401] },
      },
    },
    async () => ({ suggestion: await bills.suggestion() }),
  );

  app.post<{ Body: { name: string } }>(
    "/v1/recurring-bills/suggestion/dismissal",
    {
      schema: {
        ...protectedRoute,
        summary: "Não sugerir mais este nome",
        body: body({ name }),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      await bills.dismissSuggestion(request.body.name);
      return reply.code(204).send();
    },
  );
}

const withLowercaseCategory = (bill: RecurringBill): RecurringBill => ({
  ...bill,
  categoryId: bill.categoryId.toLowerCase(),
});
