import { describe, expect, it } from "vitest";
import { eolOf, joinNote, splitNote, withEol } from "../src/note-body";

describe("splitNote — 머리와 본문 가르기", () => {
	const cases: Record<string, string> = {
		"머리말 + 빈 줄 + 본문": '---\nworld: "[[📩 201]]"\ntags:\n  - 가\n---\n\n# 제목\n\n본문입니다.\n',
		"머리말 바로 뒤 본문": "---\na: 1\n---\n본문\n",
		"머리말 뒤 빈 줄 여럿": "---\na: 1\n---\n\n\n  \n본문\n",
		"머리말만(줄바꿈 없이 끝)": "---\na: 1\n---",
		"머리말만(줄바꿈으로 끝)": "---\na: 1\n---\n",
		"빈 머리말": "---\n---\n본문\n",
		"머리말 없음": "# 제목\n\n본문\n",
		"빈 글": "",
		"BOM + 머리말": "﻿---\na: 1\n---\n본문",
		"BOM만": "﻿본문",
		"윈도우 줄바꿈": "---\r\na: 1\r\n---\r\n\r\n본문\r\n둘째 줄\r\n",
		"본문 속의 ---": "---\na: 1\n---\n\n위\n\n---\n\n아래\n",
		"머리말이 아닌 --- 로 시작": "--- 그냥 글\n본문\n",
		"닫히지 않은 머리말": "---\na: 1\n본문\n",
	};

	for (const [name, text] of Object.entries(cases)) {
		it(`다시 이으면 글자까지 같다 — ${name}`, () => {
			const { head, body } = splitNote(text);
			expect(head + body).toBe(text);
		});
	}

	it("머리말 뒤의 빈 줄은 머리에 둔다(글상자가 빈 줄로 시작하지 않게)", () => {
		expect(splitNote("---\na: 1\n---\n\n\n본문\n")).toEqual({ head: "---\na: 1\n---\n\n\n", body: "본문\n" });
		expect(splitNote("---\r\na: 1\r\n---\r\n\r\n본문")).toEqual({ head: "---\r\na: 1\r\n---\r\n\r\n", body: "본문" });
	});

	it("본문 속의 --- 는 머리말로 보지 않는다", () => {
		expect(splitNote("---\na: 1\n---\n\n위\n\n---\n\n아래\n").body).toBe("위\n\n---\n\n아래\n");
	});

	it("머리말이 없거나 닫히지 않았으면 모두 본문", () => {
		expect(splitNote("# 제목\n본문").head).toBe("");
		expect(splitNote("---\na: 1\n본문\n").head).toBe("");
		expect(splitNote("--- 그냥 글\n본문\n").head).toBe("");
	});

	it("빈 머리말도 머리말로 본다", () => {
		expect(splitNote("---\n---\n본문\n")).toEqual({ head: "---\n---\n", body: "본문\n" });
	});

	it("BOM은 머리에 둔다", () => {
		expect(splitNote("﻿본문")).toEqual({ head: "﻿", body: "본문" });
		expect(splitNote("﻿---\na: 1\n---\n본문").body).toBe("본문");
	});
});

describe("joinNote — 머리에 새 본문 잇기", () => {
	it("머리말은 그대로 두고 본문만 바꾼다", () => {
		const { head } = splitNote("---\na: 1\n---\n\n옛 본문\n");
		expect(joinNote(head, "새 본문\n")).toBe("---\na: 1\n---\n\n새 본문\n");
	});

	it("머리말이 줄바꿈 없이 끝났으면 한 줄 띄운다(본문이 머리말에 붙지 않게)", () => {
		expect(joinNote("---\na: 1\n---", "본문")).toBe("---\na: 1\n---\n본문");
		expect(joinNote("---\r\na: 1\r\n---", "본문", "\r\n")).toBe("---\r\na: 1\r\n---\r\n본문");
	});

	it("본문을 비우면 머리만 남는다", () => {
		expect(joinNote("---\na: 1\n---\n\n", "")).toBe("---\na: 1\n---\n\n");
		expect(joinNote("---\na: 1\n---", "")).toBe("---\na: 1\n---");
	});

	it("머리말이 없으면 본문 그대로", () => {
		expect(joinNote("", "본문")).toBe("본문");
		expect(joinNote("﻿", "본문")).toBe("﻿본문");
	});
});

describe("줄바꿈 지키기", () => {
	it("윈도우식만 쓰인 글은 윈도우식으로 돌려놓는다", () => {
		expect(eolOf("가\r\n나\r\n")).toBe("\r\n");
		expect(withEol("가\n나\n", "\r\n")).toBe("가\r\n나\r\n");
	});

	it("섞였거나 \\n만 쓰인 글은 \\n", () => {
		expect(eolOf("가\n나\n")).toBe("\n");
		expect(eolOf("가\r\n나\n")).toBe("\n");
		expect(eolOf("")).toBe("\n");
		expect(withEol("가\r\n나\n", "\n")).toBe("가\n나\n");
	});

	it("이미 윈도우식인 글을 한 번 더 바꿔도 겹치지 않는다", () => {
		expect(withEol("가\r\n나", "\r\n")).toBe("가\r\n나");
	});
});
