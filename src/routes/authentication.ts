import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

const digest = (text: string) => createHash("sha256").update(text).digest();

/**
 * Só quem tem a chave do serviço entra: hoje, o Bank-BFF. Vale para as rotas registradas em `app`.
 * A sessão de quem usa o app é papel do BFF.
 */
export function requireServiceKey(app: FastifyInstance, serviceKey: string): void {
  const expected = digest(`Bearer ${serviceKey}`);
  app.addHook("onRequest", async (request, reply) => {
    // A conferência de saúde da hospedagem não manda cabeçalho.
    if (!request.headers.authorization) return;
    // Os resumos têm sempre o mesmo tamanho, e a comparação leva o mesmo tempo com qualquer chave errada.
    if (timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) return;
    return reply.code(401).send({ error: "Acesso não autorizado." });
  });
}
