"use client";

import { Icon } from "@/components/Icon";
import { useActionState, useTransition, type FormEvent } from "react";
import { startFamily, type FormState } from "@/app/actions";

const initial: FormState = { ok: false, message: "" };
const SIBLINGS = [
  { role: "", placeholder: "이름 (선택)" },
  { role: "", placeholder: "이름 (선택)" },
  { role: "", placeholder: "이름 (선택)" },
];

export function StartForm() {
  const [state, action, pending] = useActionState(startFamily, initial);
  const [, startTransition] = useTransition();
  const dup = state.rooms && state.rooms.length > 0 ? state.rooms : null;

  // 직접 제출한다 — form action으로 넘기면 안내가 뜰 때 적어 둔 내용이 모두 지워진다
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit}>
      <section className="card">
        <h2>1. 부모님</h2>
        <div className="row">
          <div className="grow">
            <label className="field" htmlFor="st-parent">호칭</label>
            <input type="text" id="st-parent" name="parentName" defaultValue="엄마" required maxLength={10} />
          </div>
          <div className="grow">
            <label className="field" htmlFor="st-time">아침 안부 문자 시각</label>
            <input type="time" id="st-time" name="checkinTime" defaultValue="09:00" required />
          </div>
        </div>
        <label className="field" htmlFor="st-phone">부모님 전화번호 (체험이면 비워도 돼요)</label>
        <input type="text" id="st-phone" name="parentPhone" inputMode="tel" placeholder="010-" />
        <label className="field" htmlFor="st-type">전화 종류</label>
        <select id="st-type" name="phoneType" defaultValue="smart">
          <option value="smart">스마트폰</option>
          <option value="2g">폴더폰</option>
          <option value="landline">집전화</option>
        </select>
      </section>

      <section className="card">
        <h2>2. 나</h2>
        <div className="row">
          <input type="text" name="childName" placeholder="내 이름" required maxLength={20} className="grow" aria-label="내 이름" />
          <input type="text" name="childRole" defaultValue="큰아들" placeholder="호칭" maxLength={10} style={{ width: 96 }} aria-label="내 호칭" />
        </div>
        <input type="hidden" name="childPhone" value="" />
      </section>

      <section className="card">
        <h2>3. 함께할 사람</h2>
        <p className="muted" style={{ marginBottom: 10 }}>형제·가족·친구 누구나 좋아요. 만들고 나면 한 명마다 초대 링크가 생겨요.</p>
        {SIBLINGS.map((s, i) => (
          <div className="row" key={i}>
            <input type="text" name="childName" placeholder={s.placeholder} maxLength={20} className="grow" aria-label={`가족 ${i + 1} 이름`} />
            <input type="text" name="childRole" defaultValue={s.role} placeholder="호칭 (딸·이모·친구)" maxLength={10} style={{ width: 96 }} aria-label={`가족 ${i + 1} 호칭`} />
            <input type="hidden" name="childPhone" value="" />
          </div>
        ))}
      </section>

      {dup && (
        <div className="alert-card" role="alert">
          <Icon name="info" />
          <div>
            <b>이 번호로 이미 만든 가족방이 있어요</b>
            <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
              {dup.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ul>
            그 가족방에 함께하려면 만든 분께 초대 링크를 받아 주세요. 내가 만든 방이라면 전에 받은 내 링크로 들어가면 돼요. 그래도 새로 만들려면 아래 버튼을 한 번 더 눌러 주세요.
            <input type="hidden" name="confirmDup" value={state.dupKey ?? ""} />
          </div>
        </div>
      )}
      {state.message && <p className="muted"><Icon name="error" /> {state.message}</p>}
      <button className="btn" disabled={pending}>
        {pending ? "만드는 중…" : dup ? "그래도 새 가족방 만들기" : "가족방 만들기"}
      </button>
    </form>
  );
}
