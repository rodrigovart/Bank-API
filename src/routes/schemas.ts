/**
 * O contrato com o Bank-BFF, que também gera a página `/docs`.
 * Campo que não está aqui não sai na resposta, mesmo que o domínio ganhe um.
 */
const text = { type: "string" } as const;
const integer = { type: "integer" } as const;
const day = { type: "string", format: "date" } as const;
const flag = { type: "boolean" } as const;
const optionalText = { type: ["string", "null"] } as const;
const optionalInteger = { type: ["integer", "null"] } as const;

const oneOf = (...values: string[]) => ({ type: "string", enum: values });
const about = <S extends object>(schema: S, description: string) => ({ ...schema, description });
const list = (items: object) => ({ type: "array", items });
const object = <P extends Record<string, unknown>>(properties: P, optional: (keyof P)[] = []) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
});

const failure = (description: string) => about(object({ error: text }), description);

/** O que toda rota de dados tem em comum. */
export const protectedRoute = { security: [{ key: [] }] };
export const failures = {
  400: failure("Parâmetro ausente ou fora do formato."),
  401: failure("Chave ausente ou errada."),
  404: failure("Não encontrado."),
};
/** As mensagens de 404, 409 e 422 são para quem usa o app. */
export const writeResponses = {
  204: { description: "Gravado.", type: "null" },
  ...failures,
  409: failure("Não combina com o que já existe."),
  422: failure("O valor não serve, e a mensagem diz por quê."),
};

const account = object(
  {
    id: text,
    kind: oneOf("checking", "savings", "credit_card"),
    name: text,
    currency: text,
    removedAt: about(optionalText, "Quando a conta deixou de vir do banco. O histórico vale, o saldo não."),
    balanceCents: about(integer, "Só em conta."),
    limitCents: about(optionalInteger, "Só em cartão."),
    usedLimitCents: about(optionalInteger, "Só em cartão. Inclui parcelas futuras: não é o valor da fatura."),
  },
  // Saldo é só de conta, e limite é só de cartão.
  ["balanceCents", "limitCents", "usedLimitCents"],
);

export const banksResponse = about(
  object({
    banks: list(
      object({
        bank: about(text, "Código do banco, como `nubank`."),
        state: about(
          oneOf("connected", "updating", "outdated", "needs_reconnection"),
          "Em `needs_reconnection`, os dados são os da última leitura.",
        ),
        lastUpdatedAt: about(optionalText, "Quando a Pluggy leu o banco."),
        syncedAt: about(optionalText, "Quando a leitura foi guardada aqui por inteiro."),
        accounts: list(account),
      }),
    ),
  }),
  "Todos os bancos.",
);

const categoryId = about(text, "Só faz sentido em gasto.");

const transaction = object({
  id: text,
  accountId: about(optionalText, "`null` é dinheiro vivo."),
  day,
  description: text,
  amountCents: about(integer, "Sempre positivo. O sentido está em `direction`."),
  currency: text,
  direction: oneOf("in", "out"),
  status: about(oneOf("posted", "pending"), "`pending` é fatura aberta, parcela futura ou agendamento."),
  purpose: about(
    oneOf("regular", "card_bill", "own_transfer"),
    "Fatura paga e transferência entre contas próprias não são gasto nem entrada.",
  ),
  installment: { ...object({ number: integer, total: integer }), type: ["object", "null"] },
  billId: optionalText,
  billMonth: about(optionalText, "Mês previsto da fatura, em `AAAA-MM`."),
  categoryId,
  countsInTotals: about(flag, "Se entra nas somas: a escolha da pessoa ou, sem ela, o que o `purpose` diz."),
  recurringBillId: about(optionalText, "A conta fixa que este lançamento pagou."),
  isManual: about(flag, "Lançado à mão. Só estes podem ser apagados."),
});

export const transactionsResponse = about(
  object({
    transactions: list(transaction),
    next: about(optionalText, "Vai em `after` para a próxima página. `null` na última."),
  }),
  "Uma página, do mais novo ao mais antigo.",
);

export const searchResponse = about(
  object({
    transactions: list(transaction),
    hasMore: about(flag, "Há mais do que `limit`. Não há outra página: um texto mais longo acha menos."),
  }),
  "Do mais novo ao mais antigo.",
);

export const monthsResponse = about(
  object({ months: list(text) }),
  "Em `AAAA-MM`, do mais novo ao mais antigo.",
);

export const billsResponse = about(
  object({
    bills: list(
      object({
        id: text,
        dueDay: day,
        closingDay: optionalText,
        totalCents: integer,
        minimumPaymentCents: optionalInteger,
        currency: text,
      }),
    ),
  }),
  "Faturas fechadas, da mais nova à mais antiga.",
);

export const transactionResponse = about(
  object({
    transaction,
    placeCategoryId: about(optionalText, "A categoria em que os próximos deste lugar já entram."),
  }),
  "O lançamento e a regra do lugar dele.",
);

export const totalsResponse = about(
  object({
    totals: list(
      object({
        month: text,
        direction: oneOf("in", "out"),
        currency: text,
        categoryId,
        accountId: about(optionalText, "`null` é dinheiro vivo."),
        amountCents: integer,
      }),
    ),
  }),
  "Uma linha por mês, sentido, moeda, categoria e conta. Só o que entra nas somas.",
);

export const categoriesResponse = about(
  object({
    categories: list(
      object({
        id: text,
        name: text,
        symbol: text,
        monthlyLimitCents: about(optionalInteger, "`null` é sem limite."),
        transactionCount: integer,
      }),
    ),
  }),
  "Todas as categorias.",
);

export const placeRulesResponse = about(
  object({
    rules: list(
      object({ place: about(text, "O nome sem acento, maiúscula nem espaço sobrando."), categoryId: text }),
    ),
  }),
  "Todas as regras.",
);

const recurringBill = {
  name: text,
  amountCents: about(integer, "O valor esperado. Se varia, é o do último pagamento."),
  amountVaries: flag,
  dayOfMonth: about(integer, "De 1 a 31. Em um mês mais curto, vale o último dia."),
  categoryId: text,
  accountId: about(optionalText, "`null` é dinheiro vivo."),
  currency: text,
};
const optional = <S extends { type: string }>(schema: S) => ({ ...schema, type: [schema.type, "null"] });

export const recurringBillsResponse = about(
  object({
    bills: list(
      object({
        id: text,
        ...recurringBill,
        payment: about(
          optional(object({ transactionId: text, day, amountCents: integer, currency: text })),
          "O lançamento que a pagou no mês.",
        ),
      }),
    ),
  }),
  "Na ordem do vencimento.",
);

export const suggestionResponse = about(
  object({
    suggestion: optional(
      object({ ...recurringBill, monthCount: about(integer, "Em quantos meses seguidos apareceu.") }),
    ),
  }),
  "`null` quando não há o que sugerir.",
);
