import {
  createCipheriv,
  createDecipheriv,
  type KeyObject,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

/** Diz o que é o arquivo e em que formato. Mudar o formato pede outro número. */
const HEADER = Buffer.from("BANKBKP1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * RSA só cifra textos curtos: ele protege uma chave nova, e ela protege o conteúdo.
 * O arquivo é: cabeçalho, chave cifrada, IV, conferência e conteúdo.
 */
export function seal(content: string, publicKey: KeyObject): Buffer {
  const key = randomBytes(32);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(HEADER);
  const body = Buffer.concat([cipher.update(gzipSync(content)), cipher.final()]);
  return Buffer.concat([
    HEADER,
    publicEncrypt({ key: publicKey, oaepHash: "sha256" }, key),
    iv,
    cipher.getAuthTag(),
    body,
  ]);
}

export function open(file: Buffer, privateKey: KeyObject): string {
  if (!file.subarray(0, HEADER.length).equals(HEADER)) throw new Error("O arquivo não é um backup do Bank.");
  let position = HEADER.length;
  const take = (size: number) => {
    position += size;
    return file.subarray(position - size, position);
  };
  try {
    const wrappedKey = take((privateKey.asymmetricKeyDetails?.modulusLength ?? 0) / 8);
    const key = privateDecrypt({ key: privateKey, oaepHash: "sha256" }, wrappedKey);
    const decipher = createDecipheriv("aes-256-gcm", key, take(IV_BYTES), { authTagLength: TAG_BYTES })
      .setAAD(HEADER)
      .setAuthTag(take(TAG_BYTES));
    return gunzipSync(Buffer.concat([decipher.update(file.subarray(position)), decipher.final()])).toString();
  } catch {
    throw new Error("Não foi possível abrir o backup: a chave é outra ou o arquivo está danificado.");
  }
}
