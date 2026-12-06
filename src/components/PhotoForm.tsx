"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { submitNewsPhoto, type FormState } from "@/app/actions";

const initial: FormState = { ok: false, message: "" };
const CAPTION_MAX = 60;
const TARGET_BYTES = 700_000; // 서버 한도(900KB)보다 넉넉히 작게
// 큰 사진부터 시도하고, 그래도 크면 더 줄인다: [긴 변 픽셀, JPEG 품질]
const STEPS: [number, number][] = [
  [1280, 0.82],
  [1280, 0.7],
  [1024, 0.7],
  [800, 0.6],
];

// 휴대폰 사진(수 MB)을 올리기 전에 브라우저에서 줄인다
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let last: Blob | null = null;
    for (const [side, quality] of STEPS) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      // 투명한 그림은 흰 바탕으로
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      last = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (last && last.size <= TARGET_BYTES) return last;
    }
    if (last) return last;
    throw new Error("변환 실패");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 올린 뒤 "한 장 더"를 누르면 폼을 새로 만들어 처음 상태로 돌린다
export function PhotoForm({ token }: { token: string }) {
  const [round, setRound] = useState(0);
  return <PhotoFormInner key={round} token={token} onAgain={() => setRound((r) => r + 1)} />;
}

function PhotoFormInner({ token, onAgain }: { token: string; onAgain: () => void }) {
  const [state, action, pending] = useActionState(submitNewsPhoto, initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Blob>();
  const [preview, setPreview] = useState<string>();
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  async function pick(file?: File) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const small = await shrink(file);
      setPhoto(small);
      setPreview(URL.createObjectURL(small));
    } catch {
      setPhoto(undefined);
      setPreview(undefined);
      setError("이 사진은 열 수 없어요. 다른 사진을 골라 주세요.");
    } finally {
      setBusy(false);
    }
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!photo) {
      setError("사진을 먼저 골라 주세요.");
      return;
    }
    const form = new FormData();
    form.set("token", token);
    form.set("caption", caption);
    form.set("photo", photo, "photo.jpg");
    startTransition(() => action(form));
  }

  if (state.ok)
    return (
      <>
        <div className="notice">{state.message}</div>
        <button type="button" className="btn secondary" onClick={onAgain}>
          한 장 더 올리기
        </button>
      </>
    );

  return (
    <form onSubmit={send}>
      <div className="photo-pick">
        <input ref={inputRef} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
        {preview && (
          <img src={preview} alt="고른 사진 미리보기" />
        )}
        <button type="button" className="btn secondary" disabled={busy || pending} onClick={() => inputRef.current?.click()}>
          <Icon name="add_photo_alternate" /> {busy ? "사진 줄이는 중…" : preview ? "다른 사진 고르기" : "사진 고르기"}
        </button>
      </div>
      <input
        type="text"
        value={caption}
        maxLength={CAPTION_MAX}
        onChange={(e) => setCaption(e.target.value)}
        placeholder="사진 아래 한 줄 (예: 서준이 운동회 날이에요)"
        aria-label="사진 멘트"
      />
      <div className="photo-count">
        {caption.length}/{CAPTION_MAX}자
      </div>
      {(error || state.message) && (
        <p className="muted" role="alert">
          <Icon name="error" /> {error || state.message}
        </p>
      )}
      <button className="btn" disabled={pending || busy || !photo}>
        {pending ? "싣는 중…" : "이번 달 신문에 싣기"}
      </button>
    </form>
  );
}
