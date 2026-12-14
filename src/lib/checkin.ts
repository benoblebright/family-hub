import "server-only";
import type { Checkin, DB, Family, SimEvent } from "./types";
import { addDays, kstAt, kstDate } from "./format";
import { newId, readDB, updateDB } from "./db";
import { classifyQuestion, summarizeReplies } from "./ai";
import { dispatchFamily, hasPendingOutbound } from "./outbox";

// 안부 문자 흐름 규칙 (요구사항 R3-1 ~ R3-6)
export const RULES = {
  resendAfterMin: 120, // 2시간 안에 답이 없으면 재문자
  callAfterMin: 60, // 재문자 후 1시간 안에도 없으면 AI 확인콜
  alertAfterMin: 30, // 확인콜을 30분 안에 안 받으면 가족 알림
  smsMaxChars: 45, // 문자 한 통(단문)에 들어가는 길이 — 어떤 휴대폰에서도 잘리지 않게
  maxLateMin: 90, // 실제 운영: 예약 실행이 이보다 늦으면 그날 안부 문자는 건너뛴다 (뒤늦게 몰아 보내지 않음)
};

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const iso = (t: number) => new Date(t).toISOString();

/** 가족별 가상 시계 (시뮬레이터 빨리감기 반영) */
export function familyNow(f: Pick<Family, "simOffsetMin">) {
  return Date.now() + (f.simOffsetMin ?? 0) * MIN;
}

export function checkinTimeOf(db: DB, familyId: string) {
  return db.parents.find((p) => p.familyId === familyId)?.checkinTime ?? "09:00";
}

// id를 정해 주면(안부 문자 단계처럼 하루에 한 번만 있어야 하는 기록) 두 곳에서 동시에 처리해도 한 건으로 남는다
export function pushEvent(db: DB, familyId: string, at: number, kind: SimEvent["kind"], text: string, extra?: Partial<Pick<SimEvent, "id" | "questionId" | "ref">>) {
  const event: SimEvent = { id: newId(), familyId, at: iso(at), kind, text, ...extra };
  const dup = extra?.id ? db.events.findIndex((e) => e.id === extra.id) : -1;
  if (dup >= 0) db.events.splice(dup, 1);
  db.events.push(event);
  return event;
}

/** 안부 답으로 읽을 수 있는 문자인가 — "1", "1번", "1 좋아 운동 다녀왔어", "좋아요" 같은 답을 받아 준다 (물음표가 있으면 질문) */
export function moodOf(text: string): 1 | 2 | 3 | null {
  const t = text.trim().replace(/[１-３]/g, (x) => String(x.charCodeAt(0) - 0xff10));
  if (/[?？]/.test(t)) return null;
  const m = t.match(/^([1-3])(?:번|(?=$|[\s.,!~…]|좋|그냥|그저|별로))/);
  if (m) return Number(m[1]) as 1 | 2 | 3;
  if (t.length > 20) return null; // 숫자 없이 말로만 답한 경우는 짧은 문자만 답으로 본다
  if (/^(좋아|좋음|좋다|좋네|좋습)/.test(t)) return 1;
  if (/^(그냥|그저 그)/.test(t)) return 2;
  if (/^(별로|안\s?좋)/.test(t)) return 3;
  return null;
}

const momName = (db: DB, familyId: string) => db.parents.find((p) => p.familyId === familyId)?.name ?? "엄마";

/** 답을 기다리는 오늘(또는 가장 최근) 안부 문자 */
export function openCheckin(db: DB, familyId: string, now: number): Checkin | undefined {
  return db.checkins
    .filter((c) => c.familyId === familyId && !c.answer && c.callResult !== "answered" && !c.alertedAt && new Date(c.sentAt).getTime() <= now)
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt))
    .at(-1);
}

/** 마지막 처리 시각부터 now까지 일어났어야 할 일을 시간 순서대로 처리한다 */
export function tick(db: DB, familyId: string, now: number) {
  const family = db.families.find((f) => f.id === familyId);
  if (!family) return;
  const last = family.lastTick ? new Date(family.lastTick).getTime() : now;
  // 실제 시간으로 도는 가족(시뮬레이터로 시계를 돌리지 않은 가족)은 "실제로 보낸 시각"을 남기고,
  // 예약 실행이 멈췄다 돌아와도 지난 문자·재문자·알림을 몰아서 보내지 않는다.
  // 시뮬레이터 가족은 빨리감기한 구간을 예정 시각대로 모두 재현한다.
  const realtime = !family.simOffsetMin;
  const from = realtime ? Math.max(last, now - RULES.maxLateMin * MIN) : last;
  const stamp = (scheduled: number) => (realtime ? now : scheduled);
  const time = checkinTimeOf(db, familyId);
  const mom = momName(db, familyId);

  // 1) 지난 구간 안에 들어온 안부 문자 발송 시각마다 문자 보내기
  for (let d = kstDate(from); d <= kstDate(now); d = addDays(d, 1)) {
    const send = kstAt(d, time).getTime();
    if (send <= from || send > now) continue;
    if (db.checkins.some((c) => c.familyId === familyId && c.date === d)) continue;
    db.checkins.push({ id: `${familyId}-${d}`, familyId, date: d, sentAt: iso(stamp(send)) });
    pushEvent(db, familyId, stamp(send), "sms_out", `[가족방] ${mom}, 좋은 아침이에요. 오늘 기분은? 1좋아 2그냥 3별로`, { id: `${familyId}-${d}-send` });
  }

  // 2) 답이 없는 안부 문자: 재문자 → 확인콜 → 가족 알림
  for (const c of db.checkins.filter((x) => x.familyId === familyId && !x.answer && !x.callResult && !x.heardAt)) {
    const sent = new Date(c.sentAt).getTime();
    if (realtime && now - sent > DAY) continue; // 하루 넘게 밀린 안부 문자는 뒤늦게 재문자·알림하지 않는다
    if (!c.resentAt && now >= sent + RULES.resendAfterMin * MIN) {
      const t = stamp(sent + RULES.resendAfterMin * MIN);
      c.resentAt = iso(t);
      pushEvent(db, familyId, t, "sms_out", `[가족방] ${mom}, 아직 답이 없어 다시 여쭤요. 1좋아 2그냥 3별로`, { id: `${familyId}-${c.date}-resend` });
    }
    if (c.resentAt && !c.callAt && now >= new Date(c.resentAt).getTime() + RULES.callAfterMin * MIN) {
      const t = stamp(new Date(c.resentAt).getTime() + RULES.callAfterMin * MIN);
      c.callAt = iso(t);
      pushEvent(db, familyId, t, "call_out", "📞 AI 확인콜 발신 — 재문자에도 1시간 동안 답이 없으셨어요", { id: `${familyId}-${c.date}-call` });
    }
    if (c.callAt && !c.callResult && now >= new Date(c.callAt).getTime() + RULES.alertAfterMin * MIN) {
      const t = stamp(new Date(c.callAt).getTime() + RULES.alertAfterMin * MIN);
      c.callResult = "missed";
      c.alertedAt = iso(t);
      pushEvent(db, familyId, t, "alert", `⚠️ ${mom}께서 오늘 안부 문자와 확인콜에 모두 답이 없으세요. 누구든 한 분이 전화해 주세요.`, { id: `${familyId}-${c.date}-alert` });
    }
  }

  family.lastTick = iso(now);
}

/** 엄마가 문자를 보냈을 때 (R3-2, R3-6, R3-7) — 질문이면 질문 텍스트를 돌려준다 */
export function momSms(db: DB, familyId: string, text: string, now: number): { question?: string } {
  const mom = momName(db, familyId);
  const t = text.trim();
  // 같은 문자를 15초 안에 또 보내면(두 번 누름) 무시한다
  const last = db.events.filter((e) => e.familyId === familyId && e.kind === "sms_in").at(-1);
  if (last && last.text === t && now - new Date(last.at).getTime() < 15_000) return {};
  pushEvent(db, familyId, now, "sms_in", t);
  const waiting = openCheckin(db, familyId, now);
  // 숫자 한 글자는 언제나 안부 답. "1 좋아 운동 다녀왔어"처럼 말을 덧붙인 답은 답을 기다리는 안부 문자가 있을 때만 답으로 읽는다
  const bare = /^[1-3１-３]$/.test(t) ? moodOf(t) : null;
  const n = bare ?? (waiting ? moodOf(t) : null);

  if (n) {
    const c = openCheckin(db, familyId, now);
    if (!c) {
      pushEvent(db, familyId, now, "sms_out", "[가족방] 고마워요! 내일 아침에 또 여쭐게요.");
      return {};
    }
    c.answer = n;
    c.answeredAt = iso(now);
    // 확인콜이 울리는 중에 문자로 답하셨으면 확인콜은 끊는다 (중복 처리 방지)
    if (c.callAt && !c.callResult) {
      c.callResult = "answered";
      pushEvent(db, familyId, now, "call_in", "📞 문자로 답하셔서 확인콜을 끊었어요");
    }
    if (n === 3) {
      c.alertedAt = iso(now);
      pushEvent(db, familyId, now, "sms_out", "[가족방] 그러셨구나. 가족방 사람들에게 전화드리라고 할게요.");
      pushEvent(db, familyId, now, "alert", `💛 ${mom}께서 오늘 '별로'라고 하셨어요. 전화 한 통 어떠세요?`);
    } else {
      pushEvent(db, familyId, now, "sms_out", `[가족방] 고마워요! ${n === 1 ? "좋은 하루 보내세요." : "가족방에 전할게요."}`);
    }
    return {};
  }

  // 답은 아니어도 문자를 보내셨으니 연락은 닿은 것 — 오늘 재문자·확인콜·무응답 알림은 멈춘다
  if (waiting) waiting.heardAt = iso(now);
  pushEvent(db, familyId, now, "sms_out", "[가족방] 가족방 사람들에게 물어볼게요. 답이 모이면 문자로 알려드릴게요.");
  return { question: t };
}

/** 확인콜 받기·거절 (R3-5) */
export function momCall(db: DB, familyId: string, answer: boolean, now: number, missedText = "📞 확인콜 거절") {
  const c = db.checkins.find((x) => x.familyId === familyId && x.callAt && !x.callResult);
  if (!c) return;
  const mom = momName(db, familyId);
  if (answer) {
    c.callResult = "answered";
    pushEvent(db, familyId, now, "call_in", `📞 ${mom}께서 확인콜을 받으셨어요 — 안부 확인 완료`);
    db.calls.push({ id: newId(), familyId, at: iso(now), kind: "callback", answered: true, minutes: 2, summary: "아침 안부 문자 무응답 → 확인콜로 안부 확인", flags: [] });
  } else {
    c.callResult = "missed";
    c.alertedAt = iso(now);
    pushEvent(db, familyId, now, "call_in", missedText);
    pushEvent(db, familyId, now, "alert", `⚠️ ${mom}께서 안부 문자와 확인콜에 답이 없으세요. 누구든 한 분이 전화해 주세요.`);
  }
}

/** 실제 AI 전화가 끝남 — 무응답 확인콜이면 그 흐름을 잇고, 운영자가 건 전화면 통화 기록만 남긴다 */
export function callFinished(db: DB, familyId: string, r: { callId?: string; answered: boolean; minutes?: number }, now: number) {
  const ref = r.callId ? `callend:${r.callId}` : undefined;
  if (ref && db.events.some((e) => e.familyId === familyId && e.ref === ref)) return;
  const mom = momName(db, familyId);
  const before = db.calls.length;
  if (db.checkins.some((x) => x.familyId === familyId && x.callAt && !x.callResult)) {
    const n = db.events.length;
    momCall(db, familyId, r.answered, now, "📞 확인콜을 받지 않으셨어요");
    const made = db.events.slice(n).find((e) => e.kind === "call_in");
    if (made && ref) made.ref = ref;
  } else {
    pushEvent(db, familyId, now, "call_in", r.answered ? `📞 ${mom}께서 안부 전화를 받으셨어요` : `📞 ${mom}께서 안부 전화를 받지 않으셨어요`, { ref });
    db.calls.push({ id: newId(), familyId, at: iso(now), kind: "regular", answered: r.answered, minutes: r.answered ? (r.minutes ?? 1) : 0, flags: [] });
  }
  // 통화 분석 결과가 뒤따라 오면 이 기록을 채운다
  const call = db.calls.slice(before).at(-1);
  if (call && r.callId) call.id = `vox-${r.callId}`;
  if (call && r.minutes && r.answered) call.minutes = r.minutes;
}

/** 통화 분석 결과(기분·요약)를 반영한다 */
export function callOutcome(db: DB, familyId: string, r: { callId?: string; mood?: 1 | 2 | 3; summary?: string; minutes?: number }, now: number, ref?: string) {
  const mom = momName(db, familyId);
  // 오늘 안부 문자에 아직 답이 없으면, 통화에서 말한 기분을 오늘 답으로 쓴다
  const c = db.checkins
    .filter((x) => x.familyId === familyId && !x.answer && now - new Date(x.sentAt).getTime() < DAY)
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt))
    .at(-1);
  if (r.mood) {
    if (c) {
      c.answer = r.mood;
      c.answeredAt = iso(now);
      c.callResult ??= "answered";
    }
    pushEvent(db, familyId, now, "call_in", `📞 통화에서 오늘 기분을 '${["좋아", "그냥", "별로"][r.mood - 1]}'라고 하셨어요`, { ref });
    if (r.mood === 3) {
      if (c) c.alertedAt = iso(now);
      pushEvent(db, familyId, now, "alert", `💛 ${mom}께서 오늘 '별로'라고 하셨어요. 전화 한 통 어떠세요?`);
    }
  } else {
    pushEvent(db, familyId, now, "system", "📞 통화 내용을 정리했어요", { ref });
  }
  const call = (r.callId && db.calls.find((x) => x.id === `vox-${r.callId}`)) || db.calls.filter((x) => x.familyId === familyId && now - new Date(x.at).getTime() < 60 * MIN).at(-1);
  if (call) {
    if (r.summary) call.summary = r.summary;
    if (r.minutes) call.minutes = r.minutes;
    if (r.mood) call.mood = r.mood === 1 ? "좋음" : r.mood === 2 ? "보통" : "조금 걱정";
  }
}

/** 가족 전원 답장 또는 마감 시각이 지난 질문 (R4-3) */
export function dueQuestions(db: DB, familyId: string, now: number) {
  const kids = db.children.filter((c) => c.familyId === familyId).map((c) => c.id);
  return db.questions.filter((q) => {
    if (q.familyId !== familyId || q.status !== "open") return false;
    if (new Date(q.deadline).getTime() <= now) return true;
    const answered = new Set(db.replies.filter((r) => r.questionId === q.id).map((r) => r.childId));
    return kids.every((k) => answered.has(k));
  });
}

/** 질문을 마감하고 요약을 만들어 엄마 폰으로 문자 발송 (R3-8) */
export async function closeQuestionWithSummary(questionId: string, familyId?: string) {
  const db = await readDB(familyId);
  const q = db.questions.find((x) => x.id === questionId);
  if (!q || q.status === "closed") return;
  const family = db.families.find((f) => f.id === q.familyId)!;
  const parent = db.parents.find((p) => p.familyId === q.familyId)!;
  const children = db.children.filter((c) => c.familyId === q.familyId);
  const summary = await summarizeReplies(q, parent.name, children, db.replies.filter((r) => r.questionId === q.id));

  await updateDB((fresh) => {
    const target = fresh.questions.find((x) => x.id === questionId);
    if (!target || target.status === "closed") return;
    target.status = "closed";
    target.summary = summary;
    pushEvent(fresh, q.familyId, familyNow(family), "sms_out", `[가족방] ${summary.sms}`);
  }, q.familyId);
}

/** 예약 실행용: 지금 처리할 일이 있는가 — 가족 문서·부모님·최근 안부 문자·열린 질문만 담긴 작은 db로도 판단할 수 있다 */
export function hasDueWork(db: DB, familyId: string, now: number) {
  const f = db.families.find((x) => x.id === familyId);
  if (!f) return false;
  if (!f.lastTick) return true; // 기준 시각을 한 번 저장해야 한다
  const draft = structuredClone(db);
  tick(draft, familyId, now);
  if (draft.events.length !== db.events.length) return true;
  return db.questions.some((q) => q.familyId === familyId && q.status === "open" && new Date(q.deadline).getTime() <= now);
}

/** 페이지·액션 진입 시 호출: 시간 흐름 처리 + 마감된 질문 요약 */
// 읽기 1번으로 끝내는 게 기본: 일어날 일이 없으면 쓰지 않는다 (lastTick만 바뀌는 쓰기 생략)
// tick은 같은 날짜·같은 단계를 두 번 처리하지 않으므로, lastTick을 저장하지 않아도 결과가 같다.
export async function processFamily(familyId: string, base?: DB): Promise<DB> {
  let db = base ?? (await readDB(familyId));
  const f = db.families.find((x) => x.id === familyId);
  if (!f) return db;
  const now = familyNow(f);

  const draft = structuredClone(db);
  tick(draft, familyId, now);
  const changed =
    !f.lastTick || // 처음엔 기준 시각을 한 번 저장해야 이후 발송 시각을 셀 수 있다
    draft.events.length !== db.events.length || JSON.stringify(draft.checkins) !== JSON.stringify(db.checkins);
  if (changed) db = await updateDB((fresh) => (tick(fresh, familyId, now), fresh), familyId);

  const due = dueQuestions(db, familyId, now);
  for (const q of due) await closeQuestionWithSummary(q.id, familyId);
  const result = due.length ? await readDB(familyId) : db;
  // 실제 발송 가족: 방금 생긴 문자·전화·알림을 진짜로 내보낸다
  if (hasPendingOutbound(result, familyId)) {
    await dispatchFamily(familyId, result).catch((err) => console.error("실제 발송 처리 실패:", err instanceof Error ? err.message : err));
  }
  return result;
}

/** 엄마 질문 열기 — 가족 시계 기준으로 마감 시각을 잡는다 */
export async function openMomQuestion(familyId: string, text: string, source: "call" | "sms" | "ars", hours = 6) {
  const { type, options } = await classifyQuestion(text);
  await updateDB((db) => {
    const f = db.families.find((x) => x.id === familyId);
    if (!f) return;
    const now = familyNow(f);
    const id = newId();
    db.questions.push({
      id,
      familyId,
      text,
      source,
      type,
      options,
      deadline: iso(now + hours * 3600_000),
      status: "open",
      createdAt: iso(now),
    });
    pushEvent(db, familyId, now, "system", `💌 함께하는 사람들에게 질문을 보냈어요: “${text}” (${hours}시간 뒤 마감)`, { questionId: id });
  }, familyId);
}

/** 다음 안부 문자 발송 시각까지 남은 분 */
export function minutesToNextCheckin(db: DB, familyId: string, now: number) {
  const time = checkinTimeOf(db, familyId);
  let next = kstAt(kstDate(now), time).getTime();
  if (next <= now) next = kstAt(addDays(kstDate(now), 1), time).getTime();
  return Math.ceil((next - now) / MIN) + 1;
}
