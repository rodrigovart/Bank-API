/** O contrato com o Bank-BFF. Campo que não está aqui não sai na resposta, mesmo que o domínio ganhe um. */
const text = { type: "string" } as const;
const integer = { type: "integer" } as const;
const optionalText = { type: ["string", "null"] } as const;
const optionalInteger = { type: ["integer", "null"] } as const;

const object = <P extends Record<string, unknown>>(properties: P, optional: (keyof P)[] = []) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
});
const list = (items: object) => ({ type: "array", items });

const account = object(
  {
    id: text,
    kind: text,
    name: text,
    currency: text,
    removedAt: optionalText,
    balanceCents: integer,
    limitCents: optionalInteger,
    usedLimitCents: optionalInteger,
  },
  // Saldo é só de conta, e limite é só de cartão.
  ["balanceCents", "limitCents", "usedLimitCents"],
);

export const banksResponse = object({
  banks: list(
    object({
      bank: text,
      state: text,
      lastUpdatedAt: optionalText,
      syncedAt: optionalText,
      accounts: list(account),
    }),
  ),
});

export const transactionsResponse = object({
  transactions: list(
    object({
      id: text,
      accountId: text,
      day: text,
      description: text,
      amountCents: integer,
      currency: text,
      direction: text,
      status: text,
      purpose: text,
      installment: { ...object({ number: integer, total: integer }), nullable: true },
      billId: optionalText,
      billMonth: optionalText,
    }),
  ),
  next: optionalText,
});

export const billsResponse = object({
  bills: list(
    object({
      id: text,
      dueDay: text,
      closingDay: optionalText,
      totalCents: integer,
      minimumPaymentCents: optionalInteger,
      currency: text,
    }),
  ),
});
