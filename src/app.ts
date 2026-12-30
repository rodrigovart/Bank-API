import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { Config } from "./config.ts";
import { ChoiceError } from "./domain/choice-error.ts";
import type { Categories, RecurringBills, TransactionChoices } from "./domain/choices.ts";
import type { BankReader } from "./domain/store.ts";
import { requireServiceKey } from "./routes/authentication.ts";
import { bankRoutes } from "./routes/banks.ts";
import { categoryRoutes } from "./routes/categories.ts";
import { docsRoutes } from "./routes/docs.ts";
import { healthRoutes } from "./routes/health.ts";
import { logBodies } from "./routes/log-bodies.ts";
import { recurringBillRoutes } from "./routes/recurring-bills.ts";
import { transactionRoutes } from "./routes/transactions.ts";

type Dependencies = Pick<Config, "logLevel" | "logBodies" | "serviceKey" | "docs"> & {
  reader: BankReader;
  categories: Categories;
  transactions: TransactionChoices;
  recurringBills: RecurringBills;
  /** Para onde o log vai. Sem ele, para a saída do processo. */
  logStream?: { write(line: string): void };
};

const REFUSALS = { not_found: 404, conflict: 409, invalid: 422 } as const;

/** Monta o servidor sem abrir porta, para os testes usarem o mesmo que vai para produção. */
export function buildApp({
  logLevel,
  logBodies: hasBodies,
  serviceKey,
  docs,
  reader,
  categories,
  transactions,
  recurringBills,
  logStream,
}: Dependencies): FastifyInstance {
  const app = Fastify({ logger: { level: logLevel, ...(logStream && { stream: logStream }) } });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof ChoiceError)
      return reply.code(REFUSALS[error.reason]).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: error.message });
    }
    // O detalhe fica no log: a mensagem interna pode revelar dado ou estrutura do servidor.
    request.log.error(error);
    return reply.code(500).send({ error: "Erro interno." });
  });

  if (docs) docsRoutes(app);
  app.register(healthRoutes);
  // Tudo que entrar neste bloco exige a chave. Rota nova de dados nasce aqui dentro.
  app.register(async (protectedApp) => {
    if (hasBodies) logBodies(protectedApp);
    requireServiceKey(protectedApp, serviceKey);
    bankRoutes(protectedApp, reader);
    categoryRoutes(protectedApp, categories);
    transactionRoutes(protectedApp, transactions);
    recurringBillRoutes(protectedApp, recurringBills);
  });

  return app;
}
