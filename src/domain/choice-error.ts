export type ChoiceFailure = "not_found" | "invalid" | "conflict";

/** Uma escolha recusada. A mensagem é para quem usa o app: diz o que fazer e não leva dado nenhum. */
export class ChoiceError extends Error {
  readonly reason: ChoiceFailure;

  constructor(reason: ChoiceFailure, message: string) {
    super(message);
    this.name = "ChoiceError";
    this.reason = reason;
  }
}
