/**
 * O contrato com o Bank-BFF, que também gera a página `/docs`.
 * Campo que não está aqui não sai na resposta, mesmo que o domínio ganhe um.
 */
const text = { type: "string" } as const;
const integer = { type: "integer" } as const;
const day = { type: "string", format: "date" } as const;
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

export const transactionsResponse = about(
  object({
    transactions: list(
      object({
        id: text,
        accountId: text,
        day,
        description: text,
        amountCents: about(integer, "Sempre positivo. O sentido está em `direction`."),
        currency: text,
        direction: oneOf("in", "out"),
        status: about(
          oneOf("posted", "pending"),
          "`pending` é fatura aberta, parcela futura ou agendamento.",
        ),
        purpose: about(
          oneOf("regular", "card_bill", "own_transfer"),
          "Fatura paga e transferência entre contas próprias não são gasto nem entrada.",
        ),
        installment: { ...object({ number: integer, total: integer }), type: ["object", "null"] },
        billId: optionalText,
        billMonth: about(optionalText, "Mês previsto da fatura, em `AAAA-MM`."),
      }),
    ),
    next: about(optionalText, "Vai em `after` para a próxima página. `null` na última."),
  }),
  "Uma página, do mais novo ao mais antigo.",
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
