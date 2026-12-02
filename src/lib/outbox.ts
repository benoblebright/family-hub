import "server-only";
import { readDB, updateDB } from "./db";
import { firestoreEnabled, getFirestore } from "./firebase";
import { isMobile, isPhone, placeCall, sendSms, voxAgentId, voxEnabled, VoxError } from "./vox";
import type { DB, Family, Outbound, SimEvent } from "./types";

// 발송함 — 기록(이벤트)으로만 남던 문자·전화·알림을, "실제 발송"을 켠 가족방에 한해 진짜로 내보낸다.
// 규칙(tick·momSms)은 그대로 두고, 그 결과로 생긴 이벤트 가운데 아직 안 나간 것을 찾아 보낸다.

const MAX_AGE_MS = 90 * 60_000; // 이보다 오래된 건은 뒤늦게 보내지 않는다

/** 진짜 문자·전화가 나가는 가족인가 — 체험 가족방과 시뮬레이터로 시계를 돌린 가족은 절대 아니다 */
export const isLive = (f: Family | undefined) => Boolean(f?.live) && !f?.demo && !f?.simOffsetMin;

export function appUrl() {
  const host = process.env.APP_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || "family-hub-eight-mu.vercel.app";
  return (host.startsWith("http") ? host : `https://${host}`).replace(/\/$/, "");
}

const outbound = (e: SimEvent) => e.kind === "sms_out" || e.kind === "call_out" || e.kind === "alert" || Boolean(e.questionId);

function pending(db: DB, f: Family) {
  const since = f.liveSince ?? "";
  return db.events.filter((e) => e.familyId === f.id && outbound(e) && !e.out && e.at >= since).sort((a, b) => a.at.localeCompare(b.at));
}

export function hasPendingOutbound(db: DB, familyId: string) {
  const f = db.families.find((x) => x.id === familyId);
  return Boolean(f && isLive(f) && pending(db, f).length);
}

const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// 발송 표시를 남긴다. claim=true면 "아직 아무도 안 집은 건"만 집는다 (예약 실행과 화면이 동시에 돌아도 한 번만 보내게)
async function mark(familyId: string, eventId: string, out: Outbound, claim = false): Promise<boolean> {
  if (firestoreEnabled()) {
    const fdb = getFirestore();
    const ref = fdb.collection("events").doc(eventId);
    if (!claim) return ref.update({ out: clean(out) }).then(() => true);
    return fdb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data()?.out) return false;
      tx.update(ref, { out: clean(out) });
      return true;
    });
  }
  return updateDB((db) => {
    const e = db.events.find((x) => x.id === eventId);
    if (!e || (claim && e.out)) return false;
    e.out = out;
    return true;
  }, familyId);
}

const errText = (err: unknown) => (err instanceof VoxError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err)).slice(0, 200);

async function deliver(db: DB, f: Family, e: SimEvent): Promise<Omit<Outbound, "at">> {
  const parent = db.parents.find((p) => p.familyId === f.id);
  const children = db.children.filter((c) => c.familyId === f.id);
  const tagged = (t: string) => (t.startsWith("[가족방]") ? t : `[가족방] ${t}`);

  if (e.kind === "sms_out") {
    if (!isMobile(parent?.phone)) return { state: "skipped", error: "문자를 받을 수 없는 번호예요" };
    const r = await sendSms(parent!.phone, e.text, e.id);
    return r.status === "failed" || r.status === "blocked" ? { state: "failed", ref: r.id, error: r.error?.code ?? r.status } : { state: "sent", ref: r.id };
  }

  if (e.kind === "call_out") {
    const agent = voxAgentId();
    if (!agent) return { state: "skipped", error: "확인콜 에이전트가 아직 없어요 (VOX_AGENT_ID)" };
    if (!isPhone(parent?.phone)) return { state: "skipped", error: "전화번호가 올바르지 않아요" };
    const r = await placeCall(parent!.phone, agent, { parent_name: parent!.name }, { familyId: f.id, eventId: e.id });
    return { state: "sent", ref: r.id };
  }

  // 함께하는 사람들에게: 알림(무응답·'별로') 또는 엄마 질문 답장 링크
  const q = e.questionId ? db.questions.find((x) => x.id === e.questionId) : undefined;
  if (e.questionId && !q) return { state: "skipped", error: "질문을 찾지 못했어요" };
  const to = children.filter((c) => isMobile(c.phone) && (!q || c.notify?.questions !== false));
  if (to.length === 0) return { state: "skipped", error: "받을 사람의 휴대폰 번호가 없어요" };
  const results = await Promise.allSettled(
    to.map((c) => {
      const text = q
        ? `[가족방] ${parent?.name ?? "엄마"} 질문: "${q.text}"\n답장하기 ${appUrl()}/f/${c.token}/q/${q.id}`
        : `${tagged(e.text)}\n가족방 ${appUrl()}/f/${c.token}`;
      return sendSms(c.phone!, text, `${e.id}-${c.id}`);
    }),
  );
  const ok = results.filter((r) => r.status === "fulfilled");
  const bad = results.filter((r) => r.status === "rejected").map((r) => errText((r as PromiseRejectedResult).reason));
  return {
    state: ok.length ? "sent" : "failed",
    ref: ok.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id).join(","),
    error: bad.length ? `${bad.length}명 실패 — ${bad[0]}` : undefined,
  };
}

/** 아직 안 나간 문자·전화·알림을 보낸다. 보낸 건수를 돌려준다 */
export async function dispatchFamily(familyId: string, base?: DB): Promise<number> {
  const db = base ?? (await readDB(familyId));
  const f = db.families.find((x) => x.id === familyId);
  if (!f || !isLive(f) || !voxEnabled()) return 0;

  let sent = 0;
  for (const e of pending(db, f)) {
    const at = new Date().toISOString();
    if (Date.now() - new Date(e.at).getTime() > MAX_AGE_MS) {
      await mark(familyId, e.id, { state: "skipped", at, error: "보낼 때를 놓쳤어요" }, true);
      continue;
    }
    if (!(await mark(familyId, e.id, { state: "sending", at }, true))) continue;
    let result: Omit<Outbound, "at">;
    try {
      result = await deliver(db, f, e);
    } catch (err) {
      result = { state: "failed", error: errText(err) };
      console.error(`실제 발송 실패 (가족 ${familyId}, ${e.kind}):`, result.error);
    }
    await mark(familyId, e.id, { ...result, at: new Date().toISOString() });
    if (result.state === "sent") sent++;
  }
  return sent;
}
