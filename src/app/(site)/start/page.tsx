import Link from "next/link";
import { StartForm } from "@/components/StartForm";
import { MyRooms } from "@/components/MyRooms";

export default function Start() {
  return (
    <>
      <div className="hello">
        <small>첫 달 무료 · 1분이면 돼요</small>
        <h1>우리 가족방 만들기</h1>
      </div>
      {/* 이미 만든 가족방이 있으면 새로 만들기 전에 돌아갈 길을 보여 준다 */}
      <MyRooms />
      <StartForm />
      <p className="footer">
        <Link href="/">← 서비스 소개</Link>
      </p>
    </>
  );
}
