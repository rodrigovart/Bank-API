import type { FastifyInstance } from "fastify";
import type { Categories, Category } from "../domain/choices.ts";
import { body, categoryId, MAX_CENTS, name, uuid } from "./inputs.ts";
import {
  categoriesResponse,
  failures,
  placeRulesResponse,
  protectedRoute,
  writeResponses,
} from "./schemas.ts";

const fields = {
  name,
  symbol: {
    type: "string",
    pattern: "^[a-z_]{1,30}$",
    description: "O nome do desenho, que só o app conhece.",
  },
  monthlyLimitCents: {
    type: ["integer", "null"],
    minimum: 1,
    maximum: MAX_CENTS,
    description: "`null` é sem limite.",
  },
};
const params = body({ id: categoryId });

export function categoryRoutes(app: FastifyInstance, categories: Categories): void {
  app.get(
    "/v1/categories",
    {
      schema: {
        ...protectedRoute,
        summary: "Categorias, na ordem das listas",
        response: { 200: categoriesResponse, 401: failures[401] },
      },
    },
    async () => ({ categories: await categories.all() }),
  );

  app.post<{ Body: Category }>(
    "/v1/categories",
    {
      schema: {
        ...protectedRoute,
        summary: "Cria uma categoria. Repetir com o mesmo `id` não cria outra",
        body: body({ id: uuid, ...fields }),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      await categories.add({ ...request.body, id: request.body.id.toLowerCase() });
      return reply.code(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: Omit<Category, "id"> }>(
    "/v1/categories/:id",
    {
      schema: {
        ...protectedRoute,
        summary: "Muda uma categoria",
        params,
        body: body(fields),
        response: writeResponses,
      },
    },
    async (request, reply) => {
      await categories.update({ ...request.body, id: request.params.id.toLowerCase() });
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: string }; Querystring: { moveTo: string } }>(
    "/v1/categories/:id",
    {
      schema: {
        ...protectedRoute,
        summary: "Apaga uma categoria e passa o que é dela para a categoria `moveTo`",
        params,
        querystring: body({ moveTo: categoryId }),
        response: writeResponses,
      },
    },
    async ({ params, query }, reply) => {
      await categories.delete(params.id.toLowerCase(), query.moveTo.toLowerCase());
      return reply.code(204).send();
    },
  );

  app.get(
    "/v1/place-rules",
    {
      schema: {
        ...protectedRoute,
        summary: "A categoria escolhida em “usar sempre neste lugar”",
        response: { 200: placeRulesResponse, 401: failures[401] },
      },
    },
    async () => ({ rules: await categories.placeRules() }),
  );
}
