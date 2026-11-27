import "server-only";
import { emptyDB, readDB } from "./db";
import { firestoreEnabled, getFirestore } from "./firebase";
import { hasDueWork, processFamily } from "./checkin";
import { cleanupDemos } from "./demo";
import { addDays, kstDate } from "./format";
import { SEED_FAMILY_ID } from "./seed";
import type { DB, Family } from "./types";

// 예약 실행 — 아무도 화면을 열지 않아도 안부 문자·재문자·확인콜·알림·질문 마감이 제때 처리되게 한다.
// 5분마다 불리므로 읽는 양이 중요하다: 가족마다 "지금 할 일이 있는지"를 문서 몇 개로 먼저 확인하고,
// 할 일이 있을 때만 그 가족 전체를 읽어 처리한다 (Firestore 무료 읽기 한도 보호).

// 실제 시간으로 운영하는 가족만 대상: 체험 가족방·기본 데모·일시중지·시뮬레이터로 시계를 돌린 가족은 화면에서 처리한다
const scheduled = (f: Family) => !f.demo && f.id !== SEED_FAMILY_ID && f.status !== "paused" && !f.simOffsetMin;

// 판단에 필요한 문서만 읽는다: 부모님(문자 시각) + 오늘·어제 안부 문자 + 열린 질문
async function dueSlice(f: Family, now: number): Promise<DB> {
  const fdb = getFirestore();
  const today = kstDate(now);
  const of = (c: string) => fdb.collection(c).where("familyId", "==", f.id);
  const [parents, c1, c2, questions] = await Promise.all([
    of("parents").limit(1).get(),
    of("checkins").where("date", "==", today).get(),
    of("checkins").where("date", "==", addDays(today, -1)).get(),
    of("questions").where("status", "==", "open").get(),
  ]);
  const rows = <T>(s: FirebaseFirestore.QuerySnapshot) => s.docs.map((d) => d.data() as T);
  const db = emptyDB();
  db.families = [f];
  db.parents = rows(parents);
  db.checkins = [...rows<DB["checkins"][number]>(c2), ...rows<DB["checkins"][number]>(c1)];
  db.questions = rows(questions);
  return db;
}

export async function runCron() {
  const now = Date.now();
  const whole = firestoreEnabled() ? null : await readDB(); // 파일 저장소(로컬)는 한 번에 전부 읽는다
  const families = whole
    ? whole.families
    : (await getFirestore().collection("families").get()).docs.map((d) => d.data() as Family);

  const cleaned = await cleanupDemos(5, families).catch((err) => (console.error("체험 가족방 정리 실패:", err), 0));

  const targets = families.filter(scheduled);
  let processed = 0;
  let failed = 0;
  for (const f of targets) {
    try {
      const slice = whole ?? (await dueSlice(f, now));
      if (!hasDueWork(slice, f.id, now)) continue;
      await processFamily(f.id);
      processed++;
    } catch (err) {
      failed++;
      console.error(`예약 실행 실패 (가족 ${f.id}):`, err instanceof Error ? err.message : err);
    }
  }
  return { families: targets.length, processed, failed, cleaned };
}
