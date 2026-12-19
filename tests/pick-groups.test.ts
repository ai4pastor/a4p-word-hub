import { describe, expect, it } from "vitest";
import { axisSection, groupOfValue, headsFor, OFF_LIST_SUB, sortCounted, valueRanks } from "../src/pick-groups";
import { sampleTaxonomy } from "./helpers";

const tax = sampleTaxonomy();
const W = axisSection("W", "World");
const D = axisSection("D", "Doctrine");

describe("고르기 창의 묶음", () => {
	it("값이 드는 묶음 — World는 대분류, 다른 축은 축만", () => {
		expect(groupOfValue(tax, "W", "📩 201 청소년부 설교", "World")).toEqual({ section: W, sub: "📖 200 설교 & 사역", kind: "W" });
		expect(groupOfValue(tax, "W", "📖 100 신학", "World")).toEqual({ section: W, sub: "📖 100 신학", kind: "W" });
		expect(groupOfValue(tax, "D", "🔖십자가", "Doctrine")).toEqual({ section: D, sub: "", kind: "D" });
		expect(W).toBe("🌍 World · 영역");
	});

	it("값 노트가 없는 값은 「목록 밖 값」 묶음", () => {
		expect(groupOfValue(tax, "D", "없는값", "Doctrine").sub).toBe(OFF_LIST_SUB);
		expect(groupOfValue(tax, "W", "📩 999 없는 영역", "World").sub).toBe(OFF_LIST_SUB);
	});

	it("머리글 — 축이 바뀌면 축 머리글, 대분류가 바뀌면 대분류 머리글", () => {
		const a = groupOfValue(tax, "W", "📩 101 조직신학", "World");
		const b = groupOfValue(tax, "W", "📩 102 성경신학", "World");
		const c = groupOfValue(tax, "W", "📩 201 청소년부 설교", "World");
		const d = groupOfValue(tax, "D", "🔖십자가", "Doctrine");
		expect(headsFor(undefined, a)).toEqual({ section: W, sub: "📖 100 신학" });
		expect(headsFor(a, b)).toEqual({ section: null, sub: null });
		expect(headsFor(b, c)).toEqual({ section: null, sub: "📖 200 설교 & 사역" });
		expect(headsFor(c, d)).toEqual({ section: D, sub: null });
		expect(headsFor(d, d)).toEqual({ section: null, sub: null });
	});

	it("축이 바뀌면 작은 묶음 이름이 같아도 머리글을 다시 그린다 · 묶음이 없는 항목은 머리글 없음", () => {
		const offW = groupOfValue(tax, "W", "없는값", "World");
		const offD = groupOfValue(tax, "D", "없는값", "Doctrine");
		expect(headsFor(offW, offD)).toEqual({ section: D, sub: OFF_LIST_SUB });
		expect(headsFor(undefined, {})).toEqual({ section: null, sub: null });
		expect(headsFor({ section: "가" }, {})).toEqual({ section: null, sub: null });
	});

	it("축 안의 차례 — PKM 폴더의 순서, 대분류는 그 아래 값 바로 앞, 모르는 값은 맨 뒤", () => {
		const rank = valueRanks(tax, "W");
		const order = ["📩 203 대예배 설교", "없는값", "📖 200 설교 & 사역", "📩 101 조직신학", "📩 201 청소년부 설교", "📖 100 신학"].sort((a, b) => rank(a) - rank(b));
		expect(order).toEqual(["📖 100 신학", "📩 101 조직신학", "📖 200 설교 & 사역", "📩 201 청소년부 설교", "📩 203 대예배 설교", "없는값"]);
	});

	it("노트가 가진 값 줄 세우기 — W · O · R · D 차례, 축 안은 분류 체계의 순서(D만 많이 쓰인 순), 모르는 값은 그 축의 끝", () => {
		const sorted = sortCounted(tax, [
			{ axis: "D", value: "🔖부활", count: 2 },
			{ axis: "D", value: "없는주제", count: 9 },
			{ axis: "R", value: "📝입력", count: 50 },
			{ axis: "D", value: "🔖십자가", count: 7 },
			{ axis: "W", value: "📩 203 대예배 설교", count: 30 },
			{ axis: "O", value: "🏷️ 연구", count: 1 },
			{ axis: "W", value: "📩 101 조직신학", count: 1 },
			{ axis: "R", value: "📝완료", count: 3 },
			{ axis: "O", value: "🏷️ 설교", count: 1 },
		]);
		expect(sorted.map((x) => x.value)).toEqual(["📩 101 조직신학", "📩 203 대예배 설교", "🏷️ 설교", "🏷️ 연구", "📝입력", "📝완료", "🔖십자가", "🔖부활", "없는주제"]);
	});
});
