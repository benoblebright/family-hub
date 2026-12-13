"use client";

import { useState } from "react";
import { copyText } from "@/lib/clipboard";
import { Icon } from "./Icon";

// 내 전용 링크 복사 — 로그인이 없어서 이 링크가 곧 내 가족방 열쇠다. 다른 기기에서도 이 링크로 들어온다.
export function MyLinkCard(props: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!(await copyText(props.url))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  return (
    <section className="card">
      <h2><Icon name="link" /> 내 전용 링크</h2>
      <p className="muted">이 링크로 언제든 다시 들어와요. 복사해서 카톡 &lsquo;나에게 보내기&rsquo;나 메모에 붙여 두면 다른 기기에서도 열 수 있어요.</p>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="grow muted" style={{ wordBreak: "break-all" }}>{props.url}</span>
        <button type="button" className="btn small secondary" onClick={copy}>
          {copied ? "복사됨" : "링크 복사"}
        </button>
      </div>
      <p className="muted" style={{ marginTop: 10 }} role="status">
        <Icon name="lock" /> 링크를 아는 사람은 누구나 내 이름으로 들어올 수 있으니, 다른 사람에게는 보내지 마세요.
      </p>
    </section>
  );
}
