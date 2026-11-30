import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { request as undiciRequest } from "undici";
import { config } from "./config";
import { decryptNgaiToken, encryptNgaiToken, type EncryptedToken } from "./ngai-token-crypto";

const tokenPath = path.join(config.dataDir, "ngai-token.json");
const authPath = path.join(config.dataDir, "ngai-auth.json");
const keyPath = path.join(homedir(), ".nga-execution-and-report", "ngai-token.key");
const NGA_SCOPE = "6af0841e-c789-4b7b-a059-1cec575fbddb/.default";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NgaiAuthMode = "pat" | "entra";
type StoredNgaiAuth = { mode: NgaiAuthMode; tenantId?: string; clientId?: string; encryptedClientSecret?: EncryptedToken };
let tokenCache: { key: string; token: string; expiresAt: number } | null = null;
let pendingToken: { key: string; promise: Promise<string> } | null = null;

function parseEncryptionKey(value: string): Buffer {
  const normalized = value.trim();
  if (!/^[a-f\d]{64}$/i.test(normalized)) {
    throw new Error("NGAI_TOKEN_ENCRYPTION_KEY must be exactly 64 hexadecimal characters.");
  }
  return Buffer.from(normalized, "hex");
}

export async function getAppEncryptionKey(): Promise<Buffer> {
  const value = process.env.NGAI_TOKEN_ENCRYPTION_KEY?.trim();
  if (value) return parseEncryptionKey(value);

  await mkdir(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  try {
    return parseEncryptionKey(await readFile(keyPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const generated = randomBytes(32);
  try {
    await writeFile(keyPath, `${generated.toString("hex")}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    return generated;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return parseEncryptionKey(await readFile(keyPath, "utf8"));
  }
}

async function readStoredToken(): Promise<EncryptedToken | null> {
  try {
    return JSON.parse(await readFile(tokenPath, "utf8")) as EncryptedToken;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function getNgaiApiToken(): Promise<string> {
  const encrypted = await readStoredToken();
  if (encrypted) return decryptNgaiToken(encrypted, await getAppEncryptionKey());
  return config.ngaiApiToken;
}

export async function saveNgaiApiToken(token: string): Promise<void> {
  const encrypted = encryptNgaiToken(token, await getAppEncryptionKey());
  await mkdir(config.dataDir, { recursive: true });
  await writeFile(tokenPath, JSON.stringify(encrypted), { encoding: "utf8", mode: 0o600 });
}

export async function removeNgaiApiToken(): Promise<void> {
  try {
    await unlink(tokenPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function getNgaiTokenStatus() {
  const encrypted = await readStoredToken();
  await getAppEncryptionKey();
  const source = encrypted ? "settings" : config.ngaiApiToken ? "environment" : "none";
  return {
    encryptionConfigured: true,
    tokenConfigured: source !== "none",
    source,
  } as const;
}

async function readNgaiAuth(): Promise<StoredNgaiAuth> {
  try {
    const saved = JSON.parse(await readFile(authPath, "utf8")) as StoredNgaiAuth;
    if (!saved || (saved.mode !== "pat" && saved.mode !== "entra")) throw new Error("Invalid NGA authentication settings.");
    return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { mode: "pat" };
    throw error;
  }
}

export async function getNgaiAuthStatus() {
  const saved = await readNgaiAuth();
  return {
    mode: saved.mode,
    tenantId: saved.tenantId ?? "",
    clientId: saved.clientId ?? "",
    clientSecretConfigured: Boolean(saved.encryptedClientSecret),
    patConfigured: (await getNgaiTokenStatus()).tokenConfigured,
  };
}

export async function saveNgaiAuthSettings(mode: NgaiAuthMode, tenantId?: string, clientId?: string, clientSecret?: string) {
  const saved = await readNgaiAuth();
  let next: StoredNgaiAuth = { ...saved, mode };
  if (mode === "entra") {
    const tenant = tenantId?.trim() ?? "";
    const client = clientId?.trim() ?? "";
    if (!GUID.test(tenant) || !GUID.test(client)) throw new TypeError("Enter valid tenant and application IDs.");
    if (clientSecret !== undefined && clientSecret.length > 4096) throw new TypeError("Client secret is too long.");
    const unchangedIdentity = saved.tenantId === tenant && saved.clientId === client;
    const encryptedClientSecret = clientSecret
      ? encryptNgaiToken(clientSecret, await getAppEncryptionKey())
      : unchangedIdentity ? saved.encryptedClientSecret : undefined;
    if (!encryptedClientSecret) throw new TypeError("Enter the client secret for this application identity.");
    next = { mode, tenantId: tenant, clientId: client, encryptedClientSecret };
  }
  await mkdir(config.dataDir, { recursive: true });
  const temporary = `${authPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(next), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, authPath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  tokenCache = null;
}

async function getEntraAccessToken(saved: StoredNgaiAuth): Promise<string> {
  if (!saved.tenantId || !GUID.test(saved.tenantId) || !saved.clientId || !GUID.test(saved.clientId) || !saved.encryptedClientSecret) {
    throw new Error("NGA Entra authentication is not configured.");
  }
  const key = JSON.stringify([saved.tenantId, saved.clientId, saved.encryptedClientSecret]);
  if (tokenCache?.key === key && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token;
  if (pendingToken?.key === key) return pendingToken.promise;
  const tenantId = saved.tenantId;
  const clientId = saved.clientId;
  const encryptedClientSecret = saved.encryptedClientSecret;
  const promise = (async () => {
    const secret = decryptNgaiToken(encryptedClientSecret, await getAppEncryptionKey());
    const body = new URLSearchParams({ client_id: clientId, client_secret: secret, scope: NGA_SCOPE, grant_type: "client_credentials" });
    let response;
    try {
      response = await undiciRequest(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: body.toString(),
        headersTimeout: 20_000,
        bodyTimeout: 20_000,
      });
      const data = await response.body.json() as { access_token?: unknown; expires_in?: unknown; error?: unknown };
      if (response.statusCode < 200 || response.statusCode >= 300 || typeof data.access_token !== "string" || !data.access_token) {
        const code = typeof data.error === "string" && /^[a-z_]{1,60}$/.test(data.error) ? data.error : "token_request_failed";
        throw new Error(`NGA Entra token request failed: ${code} (HTTP ${response.statusCode}).`);
      }
      const seconds = typeof data.expires_in === "number" && Number.isFinite(data.expires_in) && data.expires_in > 0 ? data.expires_in : 0;
      tokenCache = { key, token: data.access_token, expiresAt: Date.now() + seconds * 1000 };
      return data.access_token;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("NGA Entra token request failed:")) throw error;
      throw new Error("NGA Entra token request could not be completed. Check network and identity configuration.");
    }
  })();
  pendingToken = { key, promise };
  try {
    return await promise;
  } finally {
    if (pendingToken?.promise === promise) pendingToken = null;
  }
}

export async function getNgaiAuthHeaders(): Promise<Record<string, string>> {
  const saved = await readNgaiAuth();
  if (saved.mode === "entra") return { authorization: `Bearer ${await getEntraAccessToken(saved)}` };
  const token = await getNgaiApiToken();
  return { ...(token ? { "X-NGA-PAT": token } : {}), ...(config.ngaiCookie ? { cookie: config.ngaiCookie } : {}) };
}