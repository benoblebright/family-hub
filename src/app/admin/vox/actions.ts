"use server";

import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { createAgent, isMobile, isPhone, placeCall, sendSms, voxAgentId, voxEnabled, VoxError } from "@/lib/vox";
import { CONFIRM_AGENT } from "@/lib/vox-agent";

// 연결 점검 — 운영자가 배포된 서버에서 vox.ai 연결을 직접 시험한다.
// 결과 문구에는 전화번호를 넣지 않는다 (주소창에 남기 때문).

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim() : "");
const back = (msg: string): never => redirect(`/admin/vox?msg=${encodeURIComponent(msg)}`);
const fail = (err: unknown) => (err instanceof VoxError ? `실패 — ${err.code}: ${err.message}` : `실패 — ${err instanceof Error ? err.message : String(err)}`).slice(0, 300);

export async function testSms(form: FormData) {
  await requireAdmin();
  const to = str(form.get("to"));
  if (!voxEnabled()) back("VOX_API_KEY와 VOX_FROM_NUMBER를 먼저 넣어 주세요.");
  if (!isMobile(to)) back("받을 휴대폰 번호를 01012345678처럼 적어 주세요.");
  let msg: string;
  try {
    const r = await sendSms(to, "[가족방] 연결 시험 문자예요. 이 문자가 보이면 문자 보내기가 연결된 거예요.");
    msg = `문자 접수됨 — 상태 ${r.status}${r.error?.code ? ` (${r.error.code})` : ""}`;
  } catch (err) {
    msg = fail(err);
  }
  back(msg);
}

export async function makeAgent() {
  await requireAdmin();
  if (!voxEnabled()) back("VOX_API_KEY와 VOX_FROM_NUMBER를 먼저 넣어 주세요.");
  let msg: string;
  try {
    const r = await createAgent(CONFIRM_AGENT);
    msg = `에이전트를 만들었어요. Vercel 환경변수 VOX_AGENT_ID에 이 값을 넣어 주세요: ${r.agent_id}${r.validation_message ? ` (확인 필요: ${r.validation_message})` : ""}`;
  } catch (err) {
    msg = fail(err);
  }
  back(msg);
}

export async function testCall(form: FormData) {
  await requireAdmin();
  const to = str(form.get("to"));
  const agent = voxAgentId();
  if (!voxEnabled()) back("VOX_API_KEY와 VOX_FROM_NUMBER를 먼저 넣어 주세요.");
  if (!agent) back("VOX_AGENT_ID가 없어요. 먼저 확인콜 에이전트를 만들어 주세요.");
  if (!isPhone(to)) back("받을 전화번호를 01012345678처럼 적어 주세요.");
  let msg: string;
  try {
    const r = await placeCall(to, agent!, { parent_name: str(form.get("name")) || "어머니" }, { test: "1" });
    msg = `전화를 걸었어요 — 상태 ${r.status}`;
  } catch (err) {
    msg = fail(err);
  }
  back(msg);
}
