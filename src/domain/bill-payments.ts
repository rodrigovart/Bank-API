import type { Transaction } from "./bank.ts";

/** O pagamento da fatura demora a aparecer no cartão. */
const LONGEST_GAP_DAYS = 3;
const PAYMENT_WORDS = new Set(["pagamento", "pagto", "pgto", "pag", "boleto", "fatura", "cartao"]);

export type Movement = Pick<
  Transaction,
  "id" | "day" | "description" | "amountCents" | "currency" | "direction" | "purpose"
> & { isCard: boolean };

/**
 * Acha, nas contas, o pagamento de fatura que a fonte não marcou. Devolve os `id`.
 *
 * O cartão diz com segurança o que recebeu. Na conta, o mesmo dinheiro costuma aparecer só como "boleto".
 * Valor igual sozinho pode ser coincidência, por isso a descrição também precisa parecer um pagamento.
 * Na dúvida o lançamento conta como gasto: um gasto a mais aparece na tela, um escondido passa despercebido.
 */
export function unmarkedBillPayments(movements: Movement[]): Set<string> {
  const received = movements.filter(
    (item) => item.isCard && item.direction === "in" && item.purpose === "card_bill",
  );
  const paid = movements.filter((item) => !item.isCard && item.direction === "out");

  // O já marcado casa primeiro, para o recebimento dele não apontar para outro gasto de mesmo valor.
  const marked = pair(
    paid.filter(({ purpose }) => purpose === "card_bill"),
    received,
  );
  const explained = new Set(marked.values());
  const candidates = paid.filter((item) => item.purpose === "regular" && looksLikePayment(item.description));
  const free = received.filter(({ id }) => !explained.has(id));
  return new Set(pair(candidates, free).keys());
}

/** Casa cada pagamento com o recebimento de mesmo valor mais próximo. Cada lado entra em um par só. */
function pair(paid: Movement[], received: Movement[]): Map<string, string> {
  const value = ({ amountCents, currency }: Movement) => `${amountCents} ${currency}`;
  const receivedByValue = Map.groupBy(received, value);
  const candidates = paid
    .flatMap((from) =>
      (receivedByValue.get(value(from)) ?? []).map((to) => ({ from, to, gap: daysBetween(from, to) })),
    )
    .filter(({ gap }) => gap <= LONGEST_GAP_DAYS)
    .sort((a, b) => a.gap - b.gap);

  const pairs = new Map<string, string>();
  const used = new Set<string>();
  for (const { from, to } of candidates) {
    if (pairs.has(from.id) || used.has(to.id)) continue;
    pairs.set(from.id, to.id);
    used.add(to.id);
  }
  return pairs;
}

const daysBetween = (a: Movement, b: Movement) =>
  Math.abs(Date.parse(a.day) - Date.parse(b.day)) / 86_400_000;

function looksLikePayment(description: string): boolean {
  const plain = description.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return plain.split(/[^\p{L}\p{N}]+/u).some((word) => PAYMENT_WORDS.has(word));
}
