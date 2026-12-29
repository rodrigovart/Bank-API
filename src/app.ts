import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import type { Config } from "./config.ts";
import type { BankReader } from "./domain/store.ts";
import { requireServiceKey } from "./routes/authentication.ts";
import { bankRoutes } from "./routes/banks.ts";
import { docsRoutes } from "./routes/docs.ts";
import { healthRoutes } from "./routes/health.ts";

type Dependencies = Pick<Config, "logLevel" | "serviceKey" | "docs"> & { reader: BankReader };

/** Monta o servidor sem abrir porta, para os testes usarem o mesmo que vai para produção. */
export function buildApp({ logLevel, serviceKey, docs, reader }: Dependencies): FastifyInstance {
  const app = Fastify({ logger: { level: logLevel } });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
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
    requireServiceKey(protectedApp, serviceKey);
    bankRoutes(protectedApp, reader);
  });

  return app;
}
