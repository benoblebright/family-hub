import { Icon } from "@/components/Icon";
import { requireAdminPage } from "@/lib/admin";
import { AdminNav } from "@/components/AdminNav";
import { appUrl } from "@/lib/outbox";
import { kstLabel } from "@/lib/format";
import { recentReceived, voxStatus, VoxError, type ReceivedSms } from "@/lib/vox";
import { makeAgent, testCall, testSms } from "./actions";

export const dynamic = "force-dynamic";

const tail = (n: string | null) => (n ? `···${n.slice(-4)}` : "알 수 없음");

// 연결 점검 — vox.ai(문자·전화)가 제대로 붙었는지 운영자가 확인하는 화면
export default async function VoxAdmin({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await requireAdminPage();
  const { msg } = await searchParams;
  const s = voxStatus();
  let received: ReceivedSms[] = [];
  let receivedError = "";
  if (s.apiKey && s.fromNumber) {
    try {
      received = await recentReceived(5);
    } catch (err) {
      receivedError = err instanceof VoxError ? `${err.code}: ${err.message}` : "조회하지 못했어요";
    }
  }
  const Row = ({ ok, label, hint }: { ok: boolean; label: string; hint: string }) => (
    <li>
      <span className={`tag ${ok ? "ok" : "warn"}`}>{ok ? "됨" : "필요"}</span> <b>{label}</b>
      <div className="muted">{hint}</div>
    </li>
  );

  return (
    <>
      <AdminNav current="vox" />
      <div className="hello">
        <small>운영자 · 실제 문자·전화</small>
        <h1>연결 점검</h1>
      </div>

      {msg && (
        <section className="card" role="status">
          <b>{msg}</b>
        </section>
      )}

      <section className="card">
        <h2><Icon name="settings" /> 설정 상태</h2>
        <ul className="plain">
          <Row ok={s.apiKey} label="VOX_API_KEY" hint="vox.ai 설정 → API 키 (서버용)" />
          <Row ok={Boolean(s.fromNumber)} label={`VOX_FROM_NUMBER${s.fromNumber ? ` · ${s.fromNumber}` : ""}`} hint="구매한 070 번호 (하이픈 없이). 문자 발신·수신 부가서비스가 승인돼야 해요" />
          <Row ok={s.webhookSecret} label="VOX_WEBHOOK_SECRET" hint="vox.ai 설정 → 웹훅 → 웹훅 서명 키 발급" />
          <Row ok={Boolean(s.agentId)} label="VOX_AGENT_ID" hint="아래에서 확인콜 에이전트를 만든 뒤 나오는 값" />
        </ul>
        <p className="muted">환경변수를 바꾼 뒤에는 Vercel에서 다시 배포해야 적용돼요.</p>
      </section>

      <section className="card">
        <h2><Icon name="webhook" /> 웹훅 주소</h2>
        <p className="muted">vox.ai 설정 → 웹훅의 워크스페이스 웹훅 URL에 아래 주소를 넣고, 이벤트 구독에서 &lsquo;수신 문자&rsquo;를 켜 주세요.</p>
        <p><code>{appUrl()}/api/vox/webhook</code></p>
      </section>

      <section className="card">
        <h2><Icon name="sms" /> 시험 문자 보내기</h2>
        <form action={testSms} className="row">
          <input type="text" name="to" inputMode="tel" placeholder="받을 휴대폰 번호 (본인 번호)" required className="grow" aria-label="받을 휴대폰 번호" />
          <button className="btn small">보내기</button>
        </form>
        <p className="muted">건당 9원이에요. 실제로 문자가 나가요.</p>
      </section>

      <section className="card">
        <h2><Icon name="support_agent" /> AI 확인콜</h2>
        {s.agentId ? (
          <p className="muted">에이전트가 연결돼 있어요. 아래에서 본인 번호로 시험 전화를 걸어 보세요.</p>
        ) : (
          <form action={makeAgent}>
            <button className="btn small">확인콜 에이전트 만들기</button>
            <p className="muted">vox.ai에 &lsquo;가족방 확인콜&rsquo; 에이전트를 만들어요. 한 번만 누르면 돼요.</p>
          </form>
        )}
        <form action={testCall} className="row" style={{ marginTop: 10 }}>
          <input type="text" name="to" inputMode="tel" placeholder="받을 전화번호 (본인 번호)" required className="grow" aria-label="받을 전화번호" />
          <input type="text" name="name" placeholder="호칭 (예: 어머니)" style={{ width: 120 }} aria-label="호칭" />
          <button className="btn small secondary" disabled={!s.agentId}>시험 전화</button>
        </form>
        <p className="muted">실제로 전화가 걸리고 통화료가 나가요.</p>
      </section>

      <section className="card">
        <h2><Icon name="inbox" /> 최근 받은 문자</h2>
        {receivedError ? (
          <p className="muted">{receivedError}</p>
        ) : received.length === 0 ? (
          <p className="muted">아직 받은 문자가 없어요. 문자 수신 부가서비스가 승인된 뒤, 070 번호로 문자를 보내 보세요.</p>
        ) : (
          <ul className="plain">
            {received.map((m) => (
              <li key={String(m.id)}>
                <span className="tag gray">{tail(m.from_number)}</span> <span className="muted">{m.received_at ? kstLabel(m.received_at) : ""}</span>
                <div>{m.message}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
