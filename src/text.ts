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

/**
 * 화면에 보일 값 이름 — 앞 기호(이모지)와 글자가 붙어 있으면 한 칸 띄운다. 「🔖십자가」 → 「🔖 십자가」.
 * 보이는 글자만 바꾼다(노트와 값 이름은 그대로). 이미 띄어 쓴 이름 · 기호가 없는 이름은 그대로.
 */
export function displayValue(value: string): string {
	return value.replace(/^((?:\p{Extended_Pictographic}[\uFE0F\u200D]*)+)(?=[^\s\uFE0F\u200D])/u, "$1 ");
}

/**
 * 화면에 보일 노트 제목 — 낱말을 잇는 밑줄을 「 · 」로. 「청_사도신경 강해14_롬10_9-10」 → 「청 · 사도신경 강해14 · 롬10_9-10」.
 * 숫자 사이의 밑줄(「롬10_9」 · 「2024_01」)은 한 덩어리라 그대로 둔다.
 */
export function displayTitle(title: string): string {
	// 정규식 뒤보기(look-behind)는 쓰지 않는다 — iOS 16.4 아래에서는 뒤보기가 든 파일 전체가 읽히지 않아 플러그인이 켜지지 않는다
	const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= "0" && ch <= "9";
	return (
		title
			.replace(/_+/g, (run: string, at: number) => (isDigit(title[at - 1]) && isDigit(title[at + run.length]) ? run : " · "))
			.replace(/^ · | · $/g, "")
			.trim() || title
	);
}

const KO = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

export function compareKo(a: string, b: string): number {
	return KO.compare(a, b);
}

/** 번호로 시작하는 폴더 이름인가 — 「000. inbox」 · 「100. notes」 */
export function isNumberedFolder(name: string): boolean {
	return /^\d/.test(name);
}

/**
 * 폴더를 탐색기처럼 줄 세운다: 번호로 시작하는 폴더(000 → 100 → … → 900)가 먼저, 그다음 나머지를 이름순으로,
 * 볼트 맨 위("")는 맨 끝. 노트 수로 줄 세우면 볼 때마다 자리가 달라져 찾기 어렵다.
 */
export function compareFolders(a: string, b: string): number {
	if (a === b) return 0;
	if (a === "") return 1;
	if (b === "") return -1;
	const na = isNumberedFolder(a);
	const nb = isNumberedFolder(b);
	if (na !== nb) return na ? -1 : 1;
	return KO.compare(a, b);
}
