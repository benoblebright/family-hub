"use client";

import { useActionState, useState } from "react";
import { addFamilyMember, type FormState } from "@/app/actions";
import { Icon } from "./Icon";
import type { Child } from "@/lib/types";

const initial: FormState = { ok: false, message: "" };

// 가족 초대 링크 (R2-2) — 알림톡 연동 전에는 카톡으로 직접 보낸다
export function InviteCard(props: { origin: string; me: Child; siblings: Child[]; familyName: string; motherName: string; open: boolean; canAdd: boolean }) {
  const [copied, setCopied] = useState<string>();
  const [state, action, pending] = useActionState(addFamilyMember, initial);
  const others = props.siblings.filter((s) => s.id !== props.me.id);
  const message = (s: Child) =>
    `[가족 안부 허브] ${s.name}님, ${props.me.name}님이 '${props.familyName}'에 초대했어요.\n${props.motherName} 아침 안부와 가족들 소식을 같이 봐요.\n\n▶ ${props.origin}/f/${s.token}`;

  async function copy(s: Child) {
    try {
      await navigator.clipboard.writeText(message(s));
      setCopied(s.id);
    } catch {
      setCopied(undefined);
      prompt("아래 문구를 복사해 주세요", message(s));
    }
  }

  return (
    <details className="card" open={props.open}>
      <summary>
        <b className="summary-title"><Icon name={props.open ? "celebration" : "group_add"} /> {props.open ? "가족방이 만들어졌어요! 함께할 사람을 초대하세요" : "함께할 사람 초대"}</b>
      </summary>
      {others.length > 0 ? (
        <ul className="plain" style={{ marginTop: 10 }}>
          {others.map((s) => (
            <li key={s.id} className="row">
              <span className="grow">
                <b>{s.role}</b> {s.role === s.name ? "" : s.name}
                <br />
                <span className="muted" style={{ wordBreak: "break-all" }}>
                  {props.origin}/f/{s.token}
                </span>
              </span>
              <button type="button" className="btn small secondary" onClick={() => copy(s)}>
                {copied === s.id ? "복사됨" : "초대 문구 복사"}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted" style={{ marginTop: 10 }}>아직 함께하는 사람이 없어요.</p>
      )}
      {props.canAdd && (
        <form action={action} style={{ marginTop: 14 }}>
          <input type="hidden" name="token" value={props.me.token} />
          <label className="field" htmlFor="inv-name">한 명 더 초대하기</label>
          <div className="row">
            <input type="text" id="inv-name" name="name" placeholder="이름" required maxLength={20} className="grow" />
            <input type="text" name="role" placeholder="호칭 (딸·친구)" maxLength={10} style={{ width: 132 }} aria-label="호칭" />
            <button className="btn small" disabled={pending}>{pending ? "만드는 중…" : "추가"}</button>
          </div>
          <p className="muted" style={{ marginTop: 8 }} role="status">
            {state.message ? (
              <>
                <Icon name={state.ok ? "check_circle" : "error"} /> {state.message}
              </>
            ) : (
              "이름을 적으면 그 사람 전용 링크가 생겨요. 형제·가족·친구 누구나 좋아요."
            )}
          </p>
        </form>
      )}
      {props.open && <p className="muted">이 페이지 주소는 {props.me.name}님 전용 링크예요. 즐겨찾기 해 두세요.</p>}
    </details>
  );
}
