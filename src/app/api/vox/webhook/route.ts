import { onCallAnalyzed, onCallEnded, onSmsReceived } from "@/lib/inbound";
import { verifyWebhook } from "@/lib/vox";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// vox.ai 웹훅 — 부모님이 보낸 문자(sms_received), 확인콜 결과(call_ended, call_analyzed)가 여기로 온다.
// 서명(VOX_WEBHOOK_SECRET)이 맞는 요청만 받는다.
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhook(raw, req.headers.get("x-webhook-timestamp"), req.headers.get("x-webhook-signature"))) {
    return Response.json({ ok: false }, { status: 401 });
  }
  let body: { event?: string; sms?: unknown; call?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  try {
    const result =
      body.event === "sms_received"
        ? await onSmsReceived((body.sms ?? {}) as Parameters<typeof onSmsReceived>[0])
        : body.event === "call_ended"
          ? await onCallEnded((body.call ?? {}) as Parameters<typeof onCallEnded>[0])
          : body.event === "call_analyzed"
            ? await onCallAnalyzed((body.call ?? {}) as Parameters<typeof onCallAnalyzed>[0])
            : "ignored";
    return Response.json({ ok: true, result });
  } catch (err) {
    console.error(`vox 웹훅 처리 실패 (${body.event}):`, err instanceof Error ? err.message : err);
    return Response.json({ ok: false }, { status: 500 });
  }
}
