"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { deletePhotoFiles, newId, readDB, updateDB } from "@/lib/db";
import { createFamily, parseFamilyForm } from "@/lib/family";
import { seed } from "@/lib/seed";
import { closeQuestionWithSummary, openMomQuestion, pushEvent } from "@/lib/checkin";
import { dispatchFamily, isLive } from "@/lib/outbox";
import { digits, isPhone, placeCall, voxAgentId, voxEnabled } from "@/lib/vox";
import { ADMIN_COOKIE, requireAdmin } from "@/lib/admin";
import { fromKstInput, kstDate, weekStart } from "@/lib/format";
import type { Call, Lead, Question, WeeklyReport } from "@/lib/types";

// 운영자 화면 — 0~1단계에서 vox 웹훅·스케줄러가 할 일을 손으로 대신한다

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");
const lines = (v: FormDataEntryValue | null, max = 3) =>
  str(v)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, max);
const done = () => revalidatePath("/", "layout");

export async function login(form: FormData) {
  if (str(form.get("key")) !== process.env.ADMIN_KEY) redirect("/admin/login?error=1");
  (await cookies()).set(ADMIN_COOKIE, str(form.get("key")), { httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 30, path: "/" });
  redirect("/admin");
}

// ---- 가족 등록 (온보딩) ----

export async function createFamilyAdmin(form: FormData) {
  await requireAdmin();
  const input = parseFamilyForm(form);
  if (input.children.length === 0) throw new Error("함께할 사람을 한 명 이상 등록해 주세요.");
  const { familyId } = await createFamily(input);
  done();
  redirect(`/admin/f/${familyId}`);
}

// 첫 통화에서 받은 녹음·요약 동의 기록
export async function saveConsent(form: FormData) {
  await requireAdmin();
  const familyId = str(form.get("familyId"));
  await updateDB((db) => {
    const p = db.parents.find((x) => x.familyId === familyId);
    if (!p) return;
    p.consent = {
      recording: form.get("recording") === "on",
      summaryToChildren: form.get("summaryToChildren") === "on",
      at: new Date().toISOString(),
      how: str(form.get("how")) || "첫 통화 음성 동의",
    };
    p.callTimes = str(form.get("callTimes")) || p.callTimes;
    p.notes = str(form.get("notes")) || p.notes;
  });
  done();
}

export async function setFamilyStatus(form: FormData) {
  await requireAdmin();
  const id = str(form.get("familyId"));
  const status = str(form.get("status")) as "trial" | "active" | "paused";
  await updateDB((db) => {
    const f = db.families.find((x) => x.id === id);
    if (f) f.status = status;
  });
  done();
}

// 실제 발송 켜기·끄기 — 켜면 이 가족방의 부모님·함께하는 사람들에게 진짜 문자와 전화가 나간다
export async function setLive(form: FormData) {
  await requireAdmin();
  const id = str(form.get("familyId"));
  const on = form.get("on") === "1";
  const error = await updateDB((db) => {
    const f = db.families.find((x) => x.id === id);
    const p = db.parents.find((x) => x.familyId === id);
    if (!f || !p) return "none";
    if (!on) {
      f.live = false;
      return "";
    }
    if (f.demo) return "demo";
    if (!voxEnabled()) return "vox";
    if (!isPhone(p.phone)) return "phone";
    const now = Date.now();
    // 시뮬레이터로 돌려 둔 시계와 미래 기록을 지우고, 지금 시각부터 실제 시간으로 돈다
    const future = (t: string) => new Date(t).getTime() > now;
    db.events = db.events.filter((e) => e.familyId !== id || !future(e.at));
    db.checkins = db.checkins.filter((c) => c.familyId !== id || !future(c.sentAt));
    f.simOffsetMin = 0;
    f.lastTick = new Date(now).toISOString();
    f.live = true;
    f.liveSince = f.lastTick;
    p.phoneKey = digits(p.phone);
    pushEvent(db, id, now, "system", "실제 발송을 켰어요. 지금부터 진짜 문자와 전화가 나가요.");
    return "";
  }, id);
  done();
  redirect(`/admin/f/${id}${error ? `?live=${error}` : ""}`);
}

// 확인콜 지금 걸기 — 3시간 무응답을 기다리지 않고, 실제 발송 가족방의 부모님께 AI 전화를 바로 건다
export async function callNow(form: FormData) {
  await requireAdmin();
  const id = str(form.get("familyId"));
  const db = await readDB(id);
  const f = db.families.find((x) => x.id === id);
  const p = db.parents.find((x) => x.familyId === id);
  const agent = voxAgentId();
  let error = "";
  if (!f || !p) error = "none";
  else if (!isLive(f)) error = "off";
  else if (!voxEnabled() || !agent) error = "agent";
  else if (!isPhone(p.phone)) error = "phone";
  else {
    try {
      const r = await placeCall(p.phone, agent, { parent_name: p.name }, { familyId: id, manual: "1" });
      await updateDB((fresh) => {
        const e = pushEvent(fresh, id, Date.now(), "call_out", "📞 AI 확인콜 발신 — 운영자가 지금 걸었어요");
        e.out = { state: "sent", at: new Date().toISOString(), ref: r.id };
      }, id);
    } catch (err) {
      console.error("확인콜 걸기 실패:", err instanceof Error ? err.message : err);
      error = "call";
    }
  }
  done();
  redirect(`/admin/f/${id}?live=${error || "called"}`);
}

export async function setLeadStatus(form: FormData) {
  await requireAdmin();
  const id = str(form.get("leadId"));
  await updateDB((db) => {
    const l = db.leads.find((x) => x.id === id);
    if (l) l.status = str(form.get("status")) as Lead["status"];
  });
  done();
}

// ---- 엄마 질문 ----

export async function createQuestion(form: FormData) {
  await requireAdmin();
  const text = str(form.get("text"));
  const familyId = str(form.get("familyId"));
  if (!text || !familyId) return;
  await openMomQuestion(familyId, text, (str(form.get("source")) || "call") as Question["source"], Number(form.get("hours")) || 6);
  await dispatchFamily(familyId);
  done();
}

// 마감: 답을 모아 요약 → 엄마께 보낼 문자(단문)·전화 문구 생성, 엄마 폰(시뮬레이터)으로 발송
export async function closeQuestion(form: FormData) {
  await requireAdmin();
  await closeQuestionWithSummary(str(form.get("questionId")));
  const familyId = str(form.get("familyId"));
  if (familyId) await dispatchFamily(familyId);
  done();
}

// ---- 통화 기록 · 기억 노트 · 회상 이야기 ----

export async function addCall(form: FormData) {
  await requireAdmin();
  const familyId = str(form.get("familyId"));
  const answered = form.get("answered") === "on";
  const at = str(form.get("at"));
  const call: Call = {
    id: newId(),
    familyId,
    at: at ? fromKstInput(at) : new Date().toISOString(),
    kind: (str(form.get("kind")) || "regular") as Call["kind"],
    answered,
    minutes: answered ? Number(form.get("minutes")) || 0 : 0,
    summary: answered ? str(form.get("summary")) || undefined : undefined,
    mood: answered ? ((str(form.get("mood")) || undefined) as Call["mood"]) : undefined,
    flags: form.getAll("flag").map(str).filter(Boolean),
  };
  const memory = str(form.get("memory"));
  const story = str(form.get("storyText"));
  const momQuestion = str(form.get("momQuestion"));
  await updateDB((db) => {
    db.calls.push(call);
    if (memory) db.memories.push({ id: newId(), familyId, text: memory, createdAt: call.at });
    if (story) db.stories.push({ id: newId(), familyId, topic: str(form.get("storyTopic")) || "회상", text: story, createdAt: call.at });
  });
  // 통화 중 엄마가 남긴 질문은 바로 함께하는 사람들에게
  if (momQuestion) {
    const fd = new FormData();
    fd.set("familyId", familyId);
    fd.set("text", momQuestion);
    fd.set("source", call.kind === "ars" ? "ars" : "call");
    await createQuestion(fd);
  }
  done();
}

export async function deleteCall(form: FormData) {
  await requireAdmin();
  const id = str(form.get("id"));
  await updateDB((db) => {
    db.calls = db.calls.filter((c) => c.id !== id);
  });
  done();
}

export async function addMemory(form: FormData) {
  await requireAdmin();
  const text = str(form.get("text"));
  if (!text) return;
  await updateDB((db) => {
    db.memories.push({ id: newId(), familyId: str(form.get("familyId")), text, createdAt: new Date().toISOString() });
  });
  done();
}

export async function deleteMemory(form: FormData) {
  await requireAdmin();
  const id = str(form.get("id"));
  await updateDB((db) => {
    db.memories = db.memories.filter((m) => m.id !== id);
  });
  done();
}

export async function addStory(form: FormData) {
  await requireAdmin();
  const text = str(form.get("text"));
  if (!text) return;
  await updateDB((db) => {
    db.stories.push({ id: newId(), familyId: str(form.get("familyId")), topic: str(form.get("topic")) || "회상", text, createdAt: new Date().toISOString() });
  });
  done();
}

// ---- 주간 요약 ----

export async function saveReport(form: FormData) {
  await requireAdmin();
  const familyId = str(form.get("familyId"));
  const report: WeeklyReport = {
    id: newId(),
    familyId,
    weekOf: kstDate(weekStart()),
    summary: lines(form.get("summary")),
    topics: lines(form.get("topics")),
    mood: (str(form.get("mood")) || "보통") as WeeklyReport["mood"],
    calls: { answered: Number(form.get("answered")) || 0, scheduled: Number(form.get("scheduled")) || 0 },
  };
  if (report.summary.length === 0) return;
  await updateDB((db) => {
    // 같은 주 리포트는 덮어쓴다
    db.reports = db.reports.filter((r) => !(r.familyId === familyId && r.weekOf === report.weekOf));
    db.reports.push(report);
  });
  done();
}

// ---- 우체통 ----

export async function markPlayed(form: FormData) {
  await requireAdmin();
  const ids = new Set(form.getAll("id").map(str));
  await updateDB((db) => {
    for (const m of db.mailbox) if (ids.has(m.id)) m.played = true;
  });
  done();
}

// 데모 가족(fam1)을 처음 상태로 되돌린다 — 평가자들이 같은 데모를 만지므로 제출 전·중간에 사용
export async function resetDemo() {
  await requireAdmin();
  const fresh = seed();
  const photoFiles = await updateDB((db) => {
    const fid = "fam1";
    const files = db.photos.filter((x) => x.familyId === fid).map((x) => x.image);
    const kids = new Set(db.children.filter((c) => c.familyId === fid).map((c) => c.id));
    const qs = new Set(db.questions.filter((q) => q.familyId === fid).map((q) => q.id));
    db.families = db.families.filter((x) => x.id !== fid).concat(fresh.families);
    db.parents = db.parents.filter((x) => x.familyId !== fid).concat(fresh.parents);
    db.children = db.children.filter((x) => x.familyId !== fid).concat(fresh.children);
    db.questions = db.questions.filter((x) => x.familyId !== fid).concat(fresh.questions);
    db.replies = db.replies.filter((x) => !qs.has(x.questionId)).concat(fresh.replies);
    db.checks = db.checks.filter((x) => !kids.has(x.childId)).concat(fresh.checks);
    db.mailbox = db.mailbox.filter((x) => !kids.has(x.childId)).concat(fresh.mailbox);
    for (const k of ["reports", "calls", "memories", "stories", "checkins", "events", "photos"] as const) {
      (db[k] as { familyId: string }[]) = (db[k] as { familyId: string }[]).filter((x) => x.familyId !== fid).concat(fresh[k] as { familyId: string }[]);
    }
    return files;
  });
  await deletePhotoFiles(photoFiles);
  done();
}
