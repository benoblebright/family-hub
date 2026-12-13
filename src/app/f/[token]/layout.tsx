import Link from "next/link";
import { notFound } from "next/navigation";
import { findChildCached } from "@/lib/db";
import { SEED_FAMILY_ID } from "@/lib/seed";
import { FamilyNav } from "@/components/FamilyNav";
import { Icon } from "@/components/Icon";
import { RememberRoom } from "@/components/MyRooms";

// 가족방 영역: 상단 바(가족방 이름·설정) + 하단 탭(홈·질문·우체통·가족신문·엄마 폰)
export default async function FamilyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await findChildCached(token);
  if (!found) notFound();
  const { db, child, family } = found;
  // 누를 때마다 새로 생기는 체험 가족방 + 고정 데모 가족방
  const isDemo = family.demo === true || family.id === SEED_FAMILY_ID;
  const myAnswers = new Set(db.replies.filter((r) => r.childId === child.id).map((r) => r.questionId));
  // 내가 아직 답하지 않은 열린 질문 수 → 질문 탭 배지
  const badges = {
    questions: db.questions.filter((q) => q.familyId === family.id && q.status === "open" && !myAnswers.has(q.id)).length,
  };

  return (
    <>
      <header className="appbar no-print">
        <div className="appbar-inner">
          <Link href={`/f/${token}`} className="brand">
            <span className="ms fill brand-mark" aria-hidden="true">
              family_home
            </span>
            <span className="brand-text">
              {family.name}
              <small>
                {child.role} {child.name}
              </small>
            </span>
          </Link>
          <Link href={`/f/${token}/settings`} className="icon-btn" aria-label="내 설정">
            <Icon name="settings" />
          </Link>
        </div>
        {isDemo && (
          // 체험·데모 가족방에만: 지금 체험 중임을 알리고, 나가거나 신청하러 갈 길을 둔다
          <div className="demobar" role="note">
            <span className="demobar-text">{family.demo ? "체험 중 · 24시간 뒤 사라져요" : "데모 가족방이에요"}</span>
            <Link href="/" className="demobar-exit">
              나가기
            </Link>
            <Link href="/start" className="demobar-cta">
              신청하기
            </Link>
          </div>
        )}
      </header>
      {/* 다음에 첫 화면에서 돌아올 수 있게 이 브라우저에 기억한다 — 곧 사라지는 체험·데모 가족방은 빼고 */}
      {!isDemo && <RememberRoom token={token} family={family.name} who={`${child.role === child.name ? "" : `${child.role} `}${child.name}`} />}
      <main className="wrap has-nav">{children}</main>
      <FamilyNav token={token} badges={badges} />
    </>
  );
}
