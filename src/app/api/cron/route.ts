import { timingSafeEqual } from "crypto";
import { runCron } from "@/lib/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// 예약 실행 주소 — GitHub Actions(5분마다)와 Vercel Cron(하루 1번, 예비)이 부른다.
// CRON_SECRET을 아는 호출만 받는다. 키가 없으면 배포 환경에서는 막고, 로컬 개발에서만 열어 둔다.
function allowed(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function GET(req: Request) {
  if (!allowed(req)) return Response.json({ ok: false }, { status: 401 });
  const result = await runCron();
  return Response.json({ ok: result.failed === 0, ...result, at: new Date().toISOString() }, { status: result.failed ? 500 : 200 });
}
