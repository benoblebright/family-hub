import "server-only";
import { newId, newToken, readDB, updateDB } from "./db";
import { firestoreEnabled, getFirestore } from "./firebase";
import { SEED_FAMILY_ID } from "./seed";
import type { Family, Parent, Plan } from "./types";
import { digits, isPhone, voxEnabled } from "./vox";

// 가족방 만들기 — 운영자 등록(/admin/new)과 자가 가입(/start)이 함께 쓴다
const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");

export interface NewFamilyResult {
  familyId: string;
  tokens: string[]; // 입력 순서대로 (0번 = 만든 사람/대표 결제자 기본값)
  payerToken: string;
}

export function parseFamilyForm(form: FormData) {
  const names = form.getAll("childName").map(str);
  const roles = form.getAll("childRole").map(str);
  const phones = form.getAll("childPhone").map(str);
  const children = names
    .map((name, i) => ({ name: name.slice(0, 20), role: (roles[i] || name).slice(0, 10), phone: phones[i] || undefined, i }))
    .filter((c) => c.name);
  const time = str(form.get("checkinTime"));
  return {
    familyName: str(form.get("familyName")).slice(0, 30),
    parentName: (str(form.get("parentName")) || "엄마").slice(0, 10),
    parentPhone: str(form.get("parentPhone")),
    phoneType: (str(form.get("phoneType")) || "smart") as Parent["phoneType"],
    checkinTime: /^\d{2}:\d{2}$/.test(time) ? time : "09:00",
    callTimes: str(form.get("callTimes")) || undefined,
    notes: str(form.get("notes")) || undefined,
    plan: (["basic", "standard", "premium"].includes(str(form.get("plan"))) ? str(form.get("plan")) : "standard") as Plan,
    payer: Number(form.get("payer") ?? 0),
    leadId: str(form.get("leadId")),
    children,
  };
}

// 2026-12-20(한국 시간)까지는 직접 만든 가족방도 만들자마자 실제 발송을 켠다 — 그 뒤에는 다시 운영자가 켜야 나간다
const AUTO_LIVE_UNTIL = Date.parse("2026-12-21T00:00:00+09:00");
const AUTO_LIVE_MAX = 30; // 실제 발송 중인 가족방이 이만큼이면 자동으로는 더 켜지 않는다 (장난·오남용 대비)

/** 새 가족방을 만들자마자 실제 발송을 켜도 되는가 — 같은 부모님 번호로 이미 발송 중인 방이 있으면 겹치지 않게 켜지 않는다 */
async function canAutoLive(phone: string): Promise<boolean> {
  if (Date.now() >= AUTO_LIVE_UNTIL || !voxEnabled() || !isPhone(phone)) return false;
  const key = digits(phone);
  let lives: Family[];
  let sameNumber: Parent[];
  if (firestoreEnabled()) {
    const fdb = getFirestore();
    lives = (await fdb.collection("families").where("live", "==", true).get()).docs.map((d) => d.data() as Family);
    sameNumber = (await fdb.collection("parents").where("phoneKey", "==", key).get()).docs.map((d) => d.data() as Parent);
  } else {
    const db = await readDB();
    lives = db.families.filter((f) => f.live);
    sameNumber = db.parents.filter((p) => (p.phoneKey ?? digits(p.phone)) === key);
  }
  lives = lives.filter((f) => !f.demo);
  if (lives.length >= AUTO_LIVE_MAX) return false;
  return !sameNumber.some((p) => lives.some((f) => f.id === p.familyId));
}

export async function createFamily(input: ReturnType<typeof parseFamilyForm>, opts: { autoLive?: boolean } = {}): Promise<NewFamilyResult> {
  const familyId = newId();
  const now = new Date().toISOString();
  const tokens = input.children.map(() => newToken());
  const live = opts.autoLive ? await canAutoLive(input.parentPhone) : false;

  await updateDB((db) => {
    db.families.push({
      id: familyId,
      name: input.familyName || `${input.parentName}네 가족방`,
      plan: input.plan,
      status: "trial",
      createdAt: now,
      simOffsetMin: 0,
      lastTick: now,
      ...(live ? { live: true, liveSince: now } : {}),
    });
    db.parents.push({
      id: newId(),
      familyId,
      name: input.parentName,
      phone: input.parentPhone,
      phoneKey: (live ? digits(input.parentPhone) : input.parentPhone.replace(/\D/g, "")) || undefined,
      phoneType: input.phoneType,
      checkinTime: input.checkinTime,
      callTimes: input.callTimes,
      notes: input.notes,
      consent: { recording: false, summaryToChildren: false },
    });
    input.children.forEach((c, i) => {
      db.children.push({
        id: newId(),
        familyId,
        name: c.name,
        role: c.role,
        phone: c.phone,
        token: tokens[i],
        payer: c.i === input.payer,
        notify: { weekly: true, questions: true },
      });
    });
    db.events.push({ id: newId(), familyId, at: now, kind: "system", text: `가족방을 만들었어요. 매일 ${input.checkinTime}에 안부 문자가 가요.` });
  }, familyId); // 새 가족 문서만 쓴다
  // 운영자가 신청 건으로 등록했으면 신청 상태도 바꾼다
  if (input.leadId) {
    await updateDB((db) => {
      const lead = db.leads.find((l) => l.id === input.leadId);
      if (lead) lead.status = "onboarded";
    });
  }

  const payerIdx = Math.max(0, input.children.findIndex((c) => c.i === input.payer));
  return { familyId, tokens, payerToken: tokens[payerIdx] };
}

/** 같은 부모님 번호로 이미 만든 가족방 이름들 — 체험·데모 가족방은 뺀다. 이름만 돌려주고 링크는 주지 않는다. */
export async function roomsByParentPhone(phone: string): Promise<string[]> {
  const key = phone.replace(/\D/g, "");
  if (!key) return [];
  const real = (f: Family | undefined): f is Family => Boolean(f) && !f!.demo && f!.id !== SEED_FAMILY_ID;
  let families: (Family | undefined)[];
  if (firestoreEnabled()) {
    const fdb = getFirestore();
    const parents = (await fdb.collection("parents").where("phoneKey", "==", key).get()).docs.map((d) => d.data() as Parent);
    families = (await Promise.all(parents.map((p) => fdb.collection("families").doc(p.familyId).get()))).map((d) => d.data() as Family | undefined);
  } else {
    const db = await readDB();
    families = db.parents.filter((p) => (p.phoneKey ?? p.phone.replace(/\D/g, "")) === key).map((p) => db.families.find((f) => f.id === p.familyId));
  }
  return families.filter(real).map((f) => f.name).slice(0, 3);
}
