/** Dia do calendário, no fuso de Brasília: `2026-01-31`. */
export type Day = string;
/** Mês do calendário: `2026-01`. */
export type Month = string;

export type ConnectionState =
  /** A última atualização trouxe tudo. */
  | "connected"
  /** Uma atualização está em andamento. O que se lê agora pode estar pela metade. */
  | "updating"
  /** A última atualização falhou ou veio incompleta. Os dados anteriores continuam valendo. */
  | "outdated"
  /** Só o usuário resolve, autorizando o banco de novo. */
  | "needs_reconnection";

export type Connection = {
  /** Nome curto escolhido na configuração, como `itau`. */
  bank: string;
  state: ConnectionState;
  lastUpdatedAt: string | null;
};

export type BankAccount = {
  id: string;
  kind: "checking" | "savings";
  name: string;
  currency: string;
  balanceCents: number;
};

export type CreditCard = {
  id: string;
  kind: "credit_card";
  name: string;
  currency: string;
  limitCents: number | null;
  /** Limite tomado, com as parcelas futuras. Não é o valor da fatura. */
  usedLimitCents: number | null;
};

export type Account = BankAccount | CreditCard;

/**
 * Nem toda saída é gasto. As compras do cartão já contaram quando foram feitas, então pagar a fatura não conta de novo.
 * Transferência entre contas da própria pessoa só muda o dinheiro de lugar.
 */
export type Purpose = "regular" | "card_bill" | "own_transfer";

export type Transaction = {
  id: string;
  accountId: string;
  day: Day;
  description: string;
  /** Sempre positivo ou zero, na moeda de `currency`. Quem diz o sentido é `direction`. */
  amountCents: number;
  currency: string;
  /** `out` é gasto ou saída. `in` é entrada, estorno ou pagamento da fatura. */
  direction: "in" | "out";
  purpose: Purpose;
  status: "posted" | "pending";
  installment: { number: number; total: number } | null;
  billId: string | null;
  /** Mês previsto da fatura. Existe também em compra pendente e em parcela futura. */
  billMonth: Month | null;
};

export type Bill = {
  id: string;
  dueDay: Day;
  closingDay: Day | null;
  totalCents: number;
  minimumPaymentCents: number | null;
  currency: string;
};

/** De onde vêm os dados dos bancos. */
export interface BankSource {
  connection(bank: string): Promise<Connection>;
  accounts(bank: string): Promise<Account[]>;
  /** Recebe a conta, e não só o `id`: a moeda dela decide como ler uma compra no exterior. */
  transactions(account: Pick<Account, "id" | "currency">): Promise<Transaction[]>;
  bills(cardId: string): Promise<Bill[]>;
}

export type BankSourceFailure =
  "unauthorized" | "not_found" | "rate_limited" | "unavailable" | "invalid_response";

/** Falha ao ler os bancos. A mensagem pode ir para o log: não leva identificador nem dado do usuário. */
export class BankSourceError extends Error {
  readonly reason: BankSourceFailure;

  constructor(reason: BankSourceFailure, message: string) {
    super(message);
    this.name = "BankSourceError";
    this.reason = reason;
  }
}
