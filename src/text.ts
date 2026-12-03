/** 글자 다루기 소도구 — 옵시디언에 기대지 않는다. */

/** macOS·iCloud는 한글을 자모로 풀어(NFD) 돌려줄 때가 있다. 비교 전에는 늘 NFC로 맞춘다. */
export function nfc(s: string): string {
	return s.normalize("NFC");
}

/** 이모지 뒤에 붙는 표시 선택자(U+FE0F). 「🏷️」와 「🏷」를 같은 것으로 본다. */
export function stripVariation(s: string): string {
	return s.replace(/️/g, "");
}

/** 앞쪽의 이모지·기호·공백을 뗀 값. "📩 101 조직신학" → "101 조직신학", "🏷️ 설교" → "설교" */
export function bareOf(value: string): string {
	return value.replace(/^[^\p{L}\p{N}]+/u, "").trim();
}

/** 링크 대상 글자에서 값 이름만 — 경로("폴더/값")·확장자·소제목을 뗀다 */
export function linkName(target: string): string {
	let t = target.trim();
	const hash = t.indexOf("#");
	if (hash >= 0) t = t.slice(0, hash);
	const slash = t.lastIndexOf("/");
	if (slash >= 0) t = t.slice(slash + 1);
	if (t.toLowerCase().endsWith(".md")) t = t.slice(0, -3);
	return nfc(t.trim());
}

/** 폴더 경로 정리: 앞뒤 공백·슬래시를 떼고 NFC. 빈 값은 "" */
export function normalizeFolder(path: string): string {
	return nfc(path.trim().replace(/^\/+|\/+$/g, ""));
}

/** path가 folder 안(바로 아래든 깊든)에 있는가. folder가 ""이면 false */
export function isUnder(path: string, folder: string): boolean {
	if (!folder) return false;
	return path === folder || path.startsWith(folder + "/");
}

export function parentOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i >= 0 ? path.slice(0, i) : "";
}

export function topOf(path: string): string {
	const i = path.indexOf("/");
	return i >= 0 ? path.slice(0, i) : "";
}

const KO = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

export function compareKo(a: string, b: string): number {
	return KO.compare(a, b);
}
