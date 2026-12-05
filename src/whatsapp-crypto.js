async function encryptionKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("WHATSAPP_STORAGE_KEY must be a strong secret.");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptRecord(plaintext, recordKey, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(secret);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(recordKey),
      tagLength: 128
    },
    key,
    plaintext
  );
  return JSON.stringify({
    version: 1,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  });
}

export async function decryptRecord(record, recordKey, secret) {
  const parsed = JSON.parse(record);
  if (parsed?.version !== 1 || typeof parsed.iv !== "string" || typeof parsed.ciphertext !== "string") {
    throw new Error("Invalid encrypted record.");
  }
  const key = await encryptionKey(secret);
  return await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(parsed.iv),
      additionalData: new TextEncoder().encode(recordKey),
      tagLength: 128
    },
    key,
    fromBase64(parsed.ciphertext)
  );
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
