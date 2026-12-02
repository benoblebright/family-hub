import "server-only";
import { readDB, updateDB } from "./db";
import { firestoreEnabled, getFirestore } from "./firebase";
import { callFinished, callOutcome, familyNow, momSms, openMomQuestion, processFamily } from "./checkin";
import { dispatchFamily, isLive } from "./outbox";
import { digits } from "./vox";
import type { Family, Parent } from "./types";

// 바깥에서 들어오는 것 — 부모님이 보낸 문자, 확인콜 결과. vox.ai 웹훅이 부른다.

/** 보낸 사람 번호로 "실제 발송"이 켜진 가족을 찾는다 */
async function liveFamilyByPhone(phone: string): Promise<string | null> {
  const key = digits(phone);
  if (!key) return null;
  if (!firestoreEnabled()) {
    const db = await readDB();
    return db.parents.map((p) => db.families.find((f) => f.id === p.familyId && (p.phoneKey ?? digits(p.phone)) === key)).find(isLive)?.id ?? null;
  }
  const fdb = getFirestore();
  const parents = (await fdb.collection("parents").where("phoneKey", "==", key).get()).docs.map((d) => d.data() as Parent);
  for (const p of parents) {
    const f = (await fdb.collection("families").doc(p.familyId).get()).data() as Family | undefined;
    if (isLive(f)) return p.familyId;
  }
  return null;
}

export interface SmsIn {
  mseq?: number | string;
  from_number?: string | null;
  text?: string | null;
}

/** 부모님 문자: 숫자면 오늘 안부 답, 글이면 가족에게 보내는 질문 */
export async function onSmsReceived(sms: SmsIn) {
  const text = (sms.text ?? "").trim().slice(0, 200);
  const familyId = await liveFamilyByPhone(sms.from_number ?? "");
  if (!familyId || !text) return "ignored";
  const ref = sms.mseq != null ? `sms:${sms.mseq}` : undefined;

  await processFamily(familyId);
  const res = await updateDB((db) => {
    if (ref && db.events.some((e) => e.familyId === familyId && e.ref === ref)) return null; // 같은 문자가 두 번 온 경우
    const f = db.families.find((x) => x.id === familyId);
    if (!f) return null;
    const before = db.events.length;
    const out = momSms(db, familyId, text, familyNow(f));
    const got = db.events.slice(before).find((e) => e.kind === "sms_in");
    if (got && ref) got.ref = ref;
    return out;
  }, familyId);
  if (!res) return "duplicate";
  if (res.question) await openMomQuestion(familyId, res.question, "sms");
  await dispatchFamily(familyId);
  return res.question ? "question" : "answer";
}

export interface CallIn {
  call_id?: string;
  metadata?: { familyId?: string } | null;
  call_status?: string;
  disconnection_reason?: string | null;
  start_at?: number | null;
  end_at?: number | null;
  call_analysis?: { summary?: string | null; custom_analysis_data?: unknown } | null;
}

/** 확인콜이 끝남: 받으셨으면 안부 확인, 안 받으셨으면 가족에게 알림 */
export async function onCallEnded(call: CallIn) {
  const familyId = call.metadata?.familyId;
  if (!familyId) return "ignored";
  const answered = call.call_status === "ended" && Boolean(call.start_at);
  const minutes = call.start_at && call.end_at ? Math.max(1, Math.round((call.end_at - call.start_at) / 60_000)) : undefined;
  await updateDB((db) => {
    const f = db.families.find((x) => x.id === familyId);
    if (!f || !isLive(f)) return;
    callFinished(db, familyId, { callId: call.call_id, answered, minutes }, familyNow(f));
  }, familyId);
  await dispatchFamily(familyId);
  return answered ? "answered" : "missed";
}

// 통화 뒤 정보 추출 결과: [{ name, value }] 배열 또는 { name: value } 객체
function extracted(data: unknown): Record<string, unknown> {
  if (Array.isArray(data)) return Object.fromEntries(data.filter((x) => x && typeof x === "object" && "name" in x).map((x) => [String((x as { name: unknown }).name), (x as { value?: unknown }).value]));
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

/** 통화 분석이 끝남: 오늘 기분, 가족에게 물어볼 말, 요약을 반영 */
export async function onCallAnalyzed(call: CallIn) {
  const familyId = call.metadata?.familyId;
  if (!familyId || !call.call_id) return "ignored";
  const ref = `call:${call.call_id}`;
  const data = extracted(call.call_analysis?.custom_analysis_data);
  const mood = ({ 좋아: 1, 그냥: 2, 별로: 3 } as const)[String(data.mood ?? "") as "좋아" | "그냥" | "별로"];
  const question = typeof data.question === "string" ? data.question.trim().slice(0, 200) : "";
  const minutes = call.start_at && call.end_at ? Math.max(1, Math.round((call.end_at - call.start_at) / 60_000)) : undefined;

  const fresh = await updateDB((db) => {
    const f = db.families.find((x) => x.id === familyId);
    if (!f || !isLive(f) || db.events.some((e) => e.familyId === familyId && e.ref === ref)) return false;
    callOutcome(db, familyId, { callId: call.call_id, mood, summary: call.call_analysis?.summary ?? undefined, minutes }, familyNow(f), ref);
    return true;
  }, familyId);
  if (!fresh) return "duplicate";
  if (question) await openMomQuestion(familyId, question, "call");
  await dispatchFamily(familyId);
  return "analyzed";
}
