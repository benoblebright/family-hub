import { loadPhoto } from "@/lib/db";

// 가족신문 사진 보기. 파일명이 길고 무작위라 주소를 아는 사람(가족방에 들어온 사람)만 볼 수 있다
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const buf = await loadPhoto(name);
  if (!buf) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
