import { describe, expect, it } from "vitest";
import { lastWord, suggest, SuggestSource } from "../src/suggest";
import { sampleTaxonomy } from "./helpers";

const tax = sampleTaxonomy();
const src: SuggestSource = {
	tax,
	axes: {
		W: new Map([["📩 201 청소년부 설교", 30], ["📩 203 대예배 설교", 12], ["📩 206 설교 조각 & 영감", 50]]),
		O: new Map([["🏷️ 설교", 90]]),
		R: new Map(),
		D: new Map([["🔖십자가", 7], ["🔖성육신", 3], ["🔖성령님", 9]]),
	},
	tags: new Map([["설교준비", 4], ["청소년부", 8], ["십자가의도", 2], ["주일설교", 20]]),
};
const names = (word: string, skip?: Set<string>) => suggest(word, src, skip).map((s) => `${s.kind}:${s.value}`);

describe("찾기 칸의 값 추천", () => {
	it("마지막 낱말만 본다 — 앞의 낱말은 이름 찾기로 남는다", () => {
		expect(lastWord("거울 십자")).toEqual({ head: "거울", word: "십자" });
		expect(lastWord("십자")).toEqual({ head: "", word: "십자" });
		expect(lastWord("")).toEqual({ head: "", word: "" });
		expect(lastWord("거울 ")).toEqual({ head: "거울", word: "" });
	});

	it("문법 조각(w:201 · -d:부활)과 따옴표로 묶는 중인 낱말은 추천하지 않는다", () => {
		expect(lastWord("w:201").word).toBe("");
		expect(lastWord("거울 -d:부활").word).toBe("");
		expect(lastWord('d:"성령').word).toBe("");
	});

	it("축 차례로(W · O · R · D) 나오고 태그가 맨 끝", () => {
		expect(names("설교")).toEqual(["W:📩 206 설교 조각 & 영감", "W:📩 201 청소년부 설교", "W:📩 203 대예배 설교", "O:🏷️ 설교", "tag:설교준비", "tag:주일설교"]);
	});

	it("그 글자로 시작하는 이름이 먼저, 같으면 많이 쓰인 순 · 번호 뒤의 이름으로도 견준다", () => {
		expect(names("성")).toEqual(["W:📩 102 성경신학", "D:🔖성령님", "D:🔖성육신"]);
		expect(names("청소")[0]).toBe("W:📩 201 청소년부 설교");
		expect(names("20").filter((n) => n.startsWith("W:"))).toHaveLength(3);
	});

	it("#로 시작하면 태그만 · 이미 조건에 든 것은 빼고", () => {
		expect(names("#설교")).toEqual(["tag:설교준비", "tag:주일설교"]);
		expect(names("십자", new Set(["D\n🔖십자가"]))).toEqual(["tag:십자가의도"]);
		expect(names("#")).toEqual([]);
		expect(names("없는글자")).toEqual([]);
	});
});
