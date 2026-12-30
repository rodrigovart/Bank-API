import { ChoiceError } from "./choice-error.ts";

const letters = new Intl.Segmenter("pt-BR", { granularity: "grapheme" });

const withoutExtraSpaces = (text: string) => text.trim().replace(/\s+/gu, " ");

/** Para reconhecer o mesmo nome: o banco manda "PADARIA  AURORA" em um dia e "Padaria Aurora" no outro. */
export const nameKey = (name: string): string =>
  withoutExtraSpaces(name).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * O que não aparece na tela: com ele, dois nomes iguais para quem lê seriam diferentes. Dentro de um emoji, fica.
 * O braille em branco, `\u2800`, o Unicode conta como desenho.
 */
const EMOJI_OR_INVISIBLE = /(\p{RGI_Emoji})|[\p{Default_Ignorable_Code_Point}\u2800]/gv;

/** O nome sem espaços sobrando nem caractere invisível. Recusa o vazio, o comprido demais para as listas e o que não dá para ler. */
export function cleanName(text: string, maxLetters: number, whatFor: string): string {
  const name = withoutExtraSpaces(text.replace(EMOJI_OR_INVISIBLE, "$1"));
  // Só acento solto também é um nome vazio para quem lê.
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) throw new ChoiceError("invalid", `Dê um nome para ${whatFor}.`);
  if (/\p{Cc}/u.test(name))
    throw new ChoiceError("invalid", "O nome tem um caractere que não pode ser usado.");
  if ([...letters.segment(name)].length > maxLetters)
    throw new ChoiceError("invalid", `Use um nome com até ${maxLetters} letras.`);
  return name;
}
