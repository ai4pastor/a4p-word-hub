import { describe, expect, it } from "vitest";
import { buildTaxonomy, codeOf, describeTaxonomy, findEntry, folderAxis, markerAxis, resolveValue } from "../src/taxonomy";
import { pkm, ROOT, sampleTaxonomy } from "./helpers";

describe("축 판정", () => {
	it("이름 앞 기호로 — 표시 선택자가 있든 없든", () => {
		expect(markerAxis("📩 201 청소년부 설교")).toEqual({ axis: "W", isGroup: false });
		expect(markerAxis("📖 200 설교 & 사역")).toEqual({ axis: "W", isGroup: true });
		expect(markerAxis("🏷️ 설교")?.axis).toBe("O");
		expect(markerAxis("🏷 설교")?.axis).toBe("O");
		expect(markerAxis("📝입력")?.axis).toBe("R");
		expect(markerAxis("🔖십자가")?.axis).toBe("D");
		expect(markerAxis("홍길동")).toBeNull();
	});

	it("하위 폴더 이름으로", () => {
		expect(folderAxis("🌍 World")).toBe("W");
		expect(folderAxis("🎯 Outcome")).toBe("O");
		expect(folderAxis("🛤️ Route")).toBe("R");
		expect(folderAxis("✝️ Doctrine")).toBe("D");
		expect(folderAxis("🧭 Discipline/하위")).toBe("D");
		expect(folderAxis("👤 People")).toBeNull();
		expect(folderAxis("")).toBeNull();
	});

	it("세 자리 번호", () => {
		expect(codeOf("201 청소년부 설교")).toBe("201");
		expect(codeOf("2010 무엇")).toBeNull();
		expect(codeOf("설교")).toBeNull();
	});
});

describe("PKM 폴더 읽기", () => {
	const tax = sampleTaxonomy();

	it("축별 값 수 — 대분류와 값 노트가 아닌 것은 뺀다", () => {
		expect(tax.entries.W.map((e) => e.bare)).toEqual(["101 조직신학", "102 성경신학", "201 청소년부 설교", "203 대예배 설교", "206 설교 조각 & 영감"]);
		expect(tax.entries.O).toHaveLength(3);
		expect(tax.entries.D).toHaveLength(4);
		expect(tax.axisOf.has("홍길동")).toBe(false);
		expect(describeTaxonomy(tax)).toBe("W 영역 2 · 값 5 · O 3 · R 4 · D 4");
	});

	it("World는 번호 백의 자리로 대분류와 짝짓는다", () => {
		expect(tax.groups.W).toEqual(["📖 100 신학", "📖 200 설교 & 사역"]);
		expect(tax.byValue.W.get("📩 201 청소년부 설교")?.group).toBe("📖 200 설교 & 사역");
		expect(tax.groupEntries.get("📖 200 설교 & 사역")?.path).toBe(`${ROOT}/🌍 World/📖 200 설교 & 사역.md`);
	});

	it("Route는 입력 → 작업 → 완료 → 기록 순", () => {
		expect(tax.entries.R.map((e) => e.bare)).toEqual(["입력", "작업", "완료", "기록"]);
	});

	it("대분류 노트가 없으면 번호가 묶음 이름", () => {
		const t = buildTaxonomy(pkm("📩 301 AI 도구", "📩 302 AI 윤리"), ROOT);
		expect(t.groups.W).toEqual(["300"]);
		expect(t.entries.W[0].group).toBe("300");
	});

	it("한데 섞인 폴더도 이름 앞 기호로 읽는다", () => {
		const t = buildTaxonomy(pkm("📩 101 업무", "🏷️ 업무", "📝입력", "🔖습관", "메모"), ROOT);
		expect([t.entries.W.length, t.entries.O.length, t.entries.R.length, t.entries.D.length]).toEqual([1, 1, 1, 1]);
	});

	it("기호가 없으면 하위 폴더, 그것도 없으면 쓰인 속성으로", () => {
		const t = buildTaxonomy(pkm("Outcome/강의", "습관", "아무것도"), ROOT, {
			usage: (v) => (v === "습관" ? "D" : null),
		});
		expect(t.entries.O.map((e) => e.value)).toEqual(["강의"]);
		expect(t.entries.D.map((e) => e.value)).toEqual(["습관"]);
		expect(t.axisOf.has("아무것도")).toBe(false);
	});

	it("PKM 폴더 밖 노트와 자모가 풀린(NFD) 이름", () => {
		const nfd = "🔖십자가".normalize("NFD");
		const t = buildTaxonomy(
			[
				{ path: `${ROOT}/${nfd}.md`, basename: nfd },
				{ path: "000. inbox/🔖교회론.md", basename: "🔖교회론" },
			],
			ROOT + "/",
		);
		expect(t.entries.D.map((e) => e.value)).toEqual(["🔖십자가"]);
	});

	it("폴더를 안 정했으면 빈 체계", () => {
		expect(buildTaxonomy(pkm("📩 101 업무"), "").entries.W).toHaveLength(0);
	});
});

describe("글자로 값 맞추기", () => {
	const tax = sampleTaxonomy();
	it("이름 · 기호 뗀 이름 · 번호 · 앞부분 · 포함", () => {
		expect(resolveValue(tax, "W", "📩 201 청소년부 설교")?.code).toBe("201");
		expect(resolveValue(tax, "W", "201")?.value).toBe("📩 201 청소년부 설교");
		expect(resolveValue(tax, "W", "200")?.value).toBe("📖 200 설교 & 사역");
		expect(resolveValue(tax, "W", "청소년")?.code).toBe("201");
		expect(resolveValue(tax, "D", "십자가")?.value).toBe("🔖십자가");
		expect(resolveValue(tax, "D", "성령")?.value).toBe("🔖성령님");
		expect(resolveValue(tax, "O", "🏷 설교")?.value).toBe("🏷️ 설교");
		expect(resolveValue(tax, "D", "없는값")).toBeUndefined();
	});

	it("findEntry는 대분류 노트도 찾는다", () => {
		expect(findEntry(tax, "📖 100 신학")?.isGroup).toBe(true);
		expect(findEntry(tax, "🔖부활")?.axis).toBe("D");
		expect(findEntry(tax, "없음")).toBeUndefined();
	});
});
