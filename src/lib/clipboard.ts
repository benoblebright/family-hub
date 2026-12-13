// 글자를 클립보드에 복사한다. 브라우저가 막으면(권한·구형 브라우저) 직접 복사할 수 있게 창을 띄운다.
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    prompt("아래 내용을 복사해 주세요", text);
    return false;
  }
}
