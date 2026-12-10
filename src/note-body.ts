/**
 * 노트의 글을 머리(머리말 · 그 뒤 빈 줄)와 본문으로 가르고 다시 잇는다 — 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * 허브에서 본문을 고칠 때 머리말은 손대지 않는다: 저장하는 순간의 파일에서 머리를 다시 떼어 그대로 두고,
 * 본문 자리만 새 글로 바꾼다. 그래서 `head + body`는 언제나 원래 글과 글자까지 같아야 한다.
 */

export interface NoteParts {
	/** 맨 앞의 BOM · 머리말 덩어리(--- … ---) · 그 뒤에 이어지는 빈 줄 */
	head: string;
	body: string;
}

const HEAD = /^﻿?---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;

export function splitNote(text: string): NoteParts {
	const m = text.match(HEAD);
	if (m) return { head: m[0], body: text.slice(m[0].length) };
	// 머리말이 없으면 BOM만 머리로
	if (text.startsWith("﻿")) return { head: "﻿", body: text.slice(1) };
	return { head: "", body: text };
}

/** 머리와 새 본문을 잇는다 — 머리말이 줄바꿈 없이 끝났으면(파일 끝이 ---) 한 줄 띄운다 */
export function joinNote(head: string, body: string, eol = "\n"): string {
	if (!body) return head;
	if (head && head !== "﻿" && !/\n$/.test(head)) return head + eol + body;
	return head + body;
}

/** 이 글의 줄바꿈 — 윈도우식(CRLF)만 쓰였으면 그것으로, 아니면 \n */
export function eolOf(text: string): "\r\n" | "\n" {
	const crlf = (text.match(/\r\n/g) ?? []).length;
	if (crlf === 0) return "\n";
	const lf = (text.match(/\n/g) ?? []).length;
	return crlf === lf ? "\r\n" : "\n";
}

/** 글상자에서 나온 글(줄바꿈이 \n)을 원래 줄바꿈으로 */
export function withEol(text: string, eol: "\r\n" | "\n"): string {
	const lf = text.replace(/\r\n/g, "\n");
	return eol === "\r\n" ? lf.replace(/\n/g, "\r\n") : lf;
}
