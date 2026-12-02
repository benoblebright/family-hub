import "server-only";
import { createHmac, timingSafeEqual } from "crypto";

// vox.ai 연결 — 실제 문자 보내기·받기, AI 전화 걸기.
// 키는 서버 환경변수에만 둔다: VOX_API_KEY, VOX_FROM_NUMBER(070 번호), VOX_AGENT_ID(확인콜 에이전트), VOX_WEBHOOK_SECRET(웹훅 서명 키)

const BASE = process.env.VOX_API_BASE || "https://client-api.tryvox.co/v3"; // VOX_API_BASE는 로컬 시험용

export const digits = (phone: string | undefined | null) => (phone ?? "").replace(/\D/g, "").replace(/^82(?=1)/, "0");
export const isMobile = (phone: string | undefined | null) => /^01\d{8,9}$/.test(digits(phone));
export const isPhone = (phone: string | undefined | null) => /^0\d{8,10}$/.test(digits(phone));

export const voxFrom = () => digits(process.env.VOX_FROM_NUMBER);
export const voxEnabled = () => Boolean(process.env.VOX_API_KEY && voxFrom());
export const voxAgentId = () => process.env.VOX_AGENT_ID?.trim() || undefined;

export function voxStatus() {
  return {
    apiKey: Boolean(process.env.VOX_API_KEY),
    fromNumber: voxFrom() || undefined,
    agentId: voxAgentId(),
    webhookSecret: Boolean(process.env.VOX_WEBHOOK_SECRET),
  };
}

export class VoxError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const key = process.env.VOX_API_KEY;
  if (!key) throw new VoxError(0, "NOT_CONFIGURED", "VOX_API_KEY가 없어요.");
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* JSON이 아닌 응답 */
  }
  if (!res.ok) {
    const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
    throw new VoxError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? text.slice(0, 200));
  }
  return json as T;
}

// 문자는 EUC-KR로 나간다 — 이모지 같은 글자가 있으면 거절되므로 미리 걷어낸다
export function smsSafe(text: string, strict = false) {
  let t = text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu, "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/—/g, "-")
    .replace(/…/g, "...")
    .replace(/[ \t]+/g, " ")
    .trim();
  // 그래도 거절되면: 한글·영문·숫자·기본 문장부호만 남긴다
  if (strict) t = t.replace(/[^\n\x20-\x7E가-힣ㄱ-ㅎㅏ-ㅣ·]/g, "");
  return t;
}

export interface SmsResult {
  id: string;
  status: string;
  message_type?: string;
  error?: { code?: string; message?: string } | null;
}

/** 문자 한 건 보내기. key가 같으면 24시간 안에는 두 번 나가지 않는다 */
export async function sendSms(to: string, message: string, key?: string): Promise<SmsResult> {
  const body = (strict: boolean) => ({ from_number: voxFrom(), to_number: digits(to), message: smsSafe(message, strict) });
  try {
    return await call<SmsResult>("POST", "/sms", body(false), key);
  } catch (err) {
    if (err instanceof VoxError && err.code === "SMS_UNSUPPORTED_CHARSET") return call<SmsResult>("POST", "/sms", body(true), key && `${key}-s`);
    throw err;
  }
}

export interface CallResult {
  id: string;
  status: string;
}

/** AI 전화 걸기 — 결과는 웹훅(call_ended)으로 온다 */
export function placeCall(to: string, agentId: string, variables: Record<string, string>, metadata: Record<string, string>) {
  return call<CallResult>("POST", "/calls", {
    from_number: voxFrom(),
    to_number: digits(to),
    agent: { agent_id: agentId },
    dynamic_variables: variables,
    metadata,
  });
}

export interface ReceivedSms {
  id: string | number;
  from_number: string | null;
  to_number: string | null;
  message: string | null;
  received_at: number | null;
}

/** 최근 받은 문자 — 연결 점검용 */
export async function recentReceived(limit = 5) {
  const res = await call<{ items?: ReceivedSms[] }>("GET", `/sms/received?limit=${limit}&to_number=${voxFrom()}`);
  return res.items ?? [];
}

/** 에이전트 만들기 — 만들어진 agent_id를 돌려준다 */
export async function createAgent(payload: unknown) {
  const res = await call<{ agent_id: string; validation_message?: string | null }>("POST", "/agents", payload);
  return res;
}

// 웹훅 서명 검증: HMAC-SHA256( "{timestamp}.{원본 바디}" ), 헤더 X-Webhook-Timestamp / X-Webhook-Signature("sha256=<hex>")
export function verifyWebhook(raw: string, timestamp: string | null, signature: string | null, now = Date.now()) {
  const secret = process.env.VOX_WEBHOOK_SECRET;
  if (!secret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
  const given = signature.replace(/^sha256=/, "");
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  const want = createHmac("sha256", secret).update(`${timestamp}.${raw}`, "utf8").digest();
  return timingSafeEqual(Buffer.from(given, "hex"), want);
}
