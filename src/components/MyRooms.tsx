"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { copyText } from "@/lib/clipboard";
import { Icon } from "./Icon";

// 로그인이 없어서, 들어갔던 가족방 링크를 이 브라우저에만 기억해 둔다 (서버에는 보내지 않는다)
const KEY = "family-hub.rooms";
const MAX_ROOMS = 5;

interface Room {
  token: string;
  family: string; // 가족방 이름
  who: string; // "큰아들 민수"
  at: number; // 마지막으로 들어간 시각
}

function load(): Room[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((r): r is Room => Boolean(r) && typeof r.token === "string" && typeof r.family === "string" && typeof r.who === "string");
  } catch {
    return []; // 저장소를 못 쓰는 브라우저(사생활 보호 모드 등)에서는 기억하지 않는다
  }
}

function save(rooms: Room[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(rooms.slice(0, MAX_ROOMS)));
  } catch {
    // 저장 실패는 조용히 넘어간다 — 기억만 못 할 뿐 화면은 그대로 쓴다
  }
}

// 가족방 화면에 들어올 때마다 맨 앞에 기억한다 (체험·데모 가족방은 부르지 않는다)
export function RememberRoom(props: { token: string; family: string; who: string }) {
  const { token, family, who } = props;
  useEffect(() => {
    save([{ token, family, who, at: Date.now() }, ...load().filter((r) => r.token !== token)]);
  }, [token, family, who]);
  return null;
}

// 첫 화면·가족방 만들기 화면: 이 브라우저로 들어갔던 가족방으로 돌아가는 길
export function MyRooms() {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [copied, setCopied] = useState<string>();
  useEffect(() => setRooms(load()), []);
  if (rooms.length === 0) return null;

  // 다른 기기에서도 열 수 있게 가족방 링크를 복사한다
  async function copy(token: string) {
    if (!(await copyText(`${location.origin}/f/${token}`))) return;
    setCopied(token);
    setTimeout(() => setCopied((t) => (t === token ? undefined : t)), 2500);
  }

  function forget(token: string) {
    const next = rooms.filter((r) => r.token !== token);
    save(next);
    setRooms(next);
  }

  return (
    <section aria-label="내 가족방">
      <h2 className="section-title">내 가족방으로 돌아가기</h2>
      <div className="entry-grid">
        {rooms.map((r) => (
          <div key={r.token} className="card entry myroom">
            <Link href={`/f/${r.token}`} className="myroom-link">
              <span className="entry-icon">
                <Icon name="family_home" fill />
              </span>
              <span className="grow">
                <b>{r.family}</b>
                <span className="muted block">{r.who}</span>
              </span>
            </Link>
            <button type="button" className="icon-btn" onClick={() => copy(r.token)} aria-label={`${r.family} 링크 복사`} title="링크 복사">
              <Icon name={copied === r.token ? "check" : "content_copy"} />
            </button>
            <button type="button" className="icon-btn" onClick={() => forget(r.token)} aria-label={`${r.family} 이 기기에서 지우기`} title="이 기기에서 지우기">
              <Icon name="close" />
            </button>
          </div>
        ))}
      </div>
      <p className="muted" style={{ margin: "0 4px 12px" }}>
        <span role="status">{copied ? "링크를 복사했어요. " : ""}</span>
        이 기기의 브라우저에만 기억해요. 함께 쓰는 기기라면 ×를 눌러 지워 주세요.
      </p>
    </section>
  );
}
