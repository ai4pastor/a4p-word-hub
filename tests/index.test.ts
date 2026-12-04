import { describe, expect, it } from "vitest";
import { dateFromName, dateFromProperty, shortDate } from "../src/note-meta";
import { compareFolders, displayTitle, displayValue } from "../src/text";
import { DEFAULT_PROPS } from "../src/types";
import { buildRecord, dominantAxis, WordIndex } from "../src/word-index";
import { L, note } from "./helpers";

describe("날짜 읽기", () => {
	it("파일 이름 앞머리", () => {
		expect(dateFromName("261129_청_교리와 삶2")).toEqual({ date: "2026-11-29", rest: "청_교리와 삶2" });
		expect(dateFromName("2026-11-29 회의")).toEqual({ date: "2026-11-29", rest: "회의" });
		expect(dateFromName("20261129_메모")).toEqual({ date: "2026-11-29", rest: "메모" });
		expect(dateFromName("2026년 3월 1일 주보")?.date).toBe("2026-03-01");
		expect(dateFromName("회의 2026-03-01 정리")?.date).toBe("2026-03-01");
	});

	it("날짜가 아닌 숫자", () => {
		expect(dateFromName("101 조직신학")).toBeNull();
		expect(dateFromName("261329_잘못된 달")).toBeNull();
		expect(dateFromName("1234567 번호")).toBeNull();
	});

	it("속성 값", () => {
		expect(dateFromProperty("2026-03-17T21:48")).toBe("2026-03-17");
		expect(dateFromProperty("2026-02-13 23:23")).toBe("2026-02-13");
		expect(dateFromProperty("어제")).toBeNull();
		expect(dateFromProperty(null)).toBeNull();
		expect(shortDate("2026-11-29")).toBe("26.11.29");
	});
});

describe("화면에 보일 글자", () => {
	it("값 이름 — 기호와 글자가 붙어 있으면 띄운다", () => {
		expect(displayValue("🔖십자가")).toBe("🔖 십자가");
		expect(displayValue("📝완료")).toBe("📝 완료");
		expect(displayValue("🏷️설교")).toBe("🏷️ 설교");
		expect(displayValue("📩 201 청소년부 설교")).toBe("📩 201 청소년부 설교");
		expect(displayValue("#태그")).toBe("#태그");
		expect(displayValue("습관")).toBe("습관");
	});

	it("노트 제목 — 낱말을 잇는 밑줄만 가운뎃점으로", () => {
		expect(displayTitle("청_사도신경 강해14_다시 오실 주님_롬10_9-10")).toBe("청 · 사도신경 강해14 · 다시 오실 주님 · 롬10_9-10");
		expect(displayTitle("발췌_웨슬리 힐 주기도문_마6_13_hm")).toBe("발췌 · 웨슬리 힐 주기도문 · 마6_13 · hm");
		expect(displayTitle("2024_01_회의")).toBe("2024_01 · 회의");
		expect(displayTitle("밑줄 없는 제목")).toBe("밑줄 없는 제목");
		expect(displayTitle("_")).toBe("_");
	});
});

describe("노트 기록 만들기", () => {
	it("목록 · 글 한 줄 · 빈 항목 · 따옴표 없는 링크", () => {
		const rec = note("261129_청_거울", {
			world: [L("📩 201 청소년부 설교"), null],
			outcome: L("🏷️ 설교"),
			route: [["📝완료"]],
			doctrine: [L("🔖십자가"), L("🔖부활"), L("🔖십자가")],
			tags: ["청소년부", "#2026"],
		});
		expect(rec.values.W).toEqual(["📩 201 청소년부 설교"]);
		expect(rec.values.O).toEqual(["🏷️ 설교"]);
		expect(rec.values.R).toEqual(["📝완료"]);
		expect(rec.values.D).toEqual(["🔖십자가", "🔖부활"]);
		expect(rec.tags).toEqual(["청소년부", "2026"]);
		expect(rec.date).toBe("2026-11-29");
		expect(rec.title).toBe("청_거울");
		expect(rec.top).toBe("300. 설교");
		expect(rec.anyWord).toBe(true);
	});

	it("링크가 아닌 글은 따로 담는다", () => {
		const rec = note("메모", { world: "201 청소년부 설교", doctrine: ["십자가", L("🔖부활")] });
		expect(rec.plain.W).toEqual(["201 청소년부 설교"]);
		expect(rec.values.W).toEqual([]);
		expect(rec.plain.D).toEqual(["십자가"]);
		expect(rec.values.D).toEqual(["🔖부활"]);
	});

	it("경로형 · 별칭 링크는 값 이름만", () => {
		const rec = note("메모", { world: L("900/910. PKM/📩 101 조직신학|조직"), doctrine: [L("🔖부활#정의")] });
		expect(rec.values.W).toEqual(["📩 101 조직신학"]);
		expect(rec.values.D).toEqual(["🔖부활"]);
	});

	it("속성 줄만 있고 값이 없는 노트", () => {
		const rec = note("빈 노트", { world: null, outcome: [], route: "" });
		expect(rec.hasKey).toEqual({ W: true, O: true, R: true, D: false });
		expect(rec.anyWord).toBe(false);
	});

	it("머리말이 없으면 고친 날을 날짜로", () => {
		const rec = buildRecord({ path: "메모.md", basename: "메모", mtime: Date.UTC(2026, 0, 15, 12), ctime: 0, frontmatter: null }, DEFAULT_PROPS);
		expect(rec.date).toBe("2026-01-15");
		expect(rec.dateGuessed).toBe(true);
		expect(rec.top).toBe("");
	});

	it("속성의 날짜", () => {
		const rec = note("회의록", { created: "2026-05-01T09:00", world: L("📩 101 조직신학") });
		expect(rec.date).toBe("2026-05-01");
		expect(rec.dateGuessed).toBe(false);
	});
});

describe("색인", () => {
	it("넣기 · 바꾸기 · 빼기 · 폴더 통째 빼기", () => {
		const idx = new WordIndex();
		idx.set(note("가", { world: L("📩 101 조직신학") }, "A"));
		idx.set(note("나", { world: L("📩 101 조직신학") }, "A/하위"));
		idx.set(note("다", { doctrine: [L("습관")] }, "B"));
		expect(idx.size).toBe(3);
		const v = idx.version;
		idx.set(note("가", { world: L("📩 102 성경신학") }, "A"));
		expect(idx.size).toBe(3);
		expect(idx.version).toBeGreaterThan(v);
		expect(idx.get("A/가.md")?.values.W).toEqual(["📩 102 성경신학"]);
		expect(idx.removeUnder("A")).toBe(2);
		expect(idx.list().map((r) => r.name)).toEqual(["다"]);
		expect(idx.remove("없는 노트.md")).toBe(false);
	});

	it("값이 어느 축에서 많이 쓰였나", () => {
		const idx = new WordIndex();
		idx.set(note("가", { doctrine: [L("습관")] }));
		idx.set(note("나", { doctrine: [L("습관")] }));
		idx.set(note("다", { world: L("습관") }));
		expect(dominantAxis(idx.usage().get("습관"))).toBe("D");
		expect(dominantAxis(undefined)).toBeNull();
	});
});

describe("폰에서도 켜지는 코드", () => {
	it("정규식 뒤보기를 쓰지 않는다 — iOS 16.4 아래에서는 뒤보기가 든 파일 전체가 읽히지 않는다", async () => {
		const fs = await import("node:fs");
		const path = await import("node:path");
		const dir = path.resolve(__dirname, "../src");
		const found: string[] = [];
		for (const name of fs.readdirSync(dir)) {
			if (!name.endsWith(".ts")) continue;
			const text = fs.readFileSync(path.join(dir, name), "utf8");
			if (/\(\?<[!=]/.test(text)) found.push(name);
		}
		expect(found).toEqual([]);
	});

	it("숫자 사이 밑줄은 그대로, 낱말을 잇는 밑줄만 가운뎃점으로", () => {
		expect(displayTitle("청_사도신경 강해14_롬10_9-10")).toBe("청 · 사도신경 강해14 · 롬10_9-10");
		expect(displayTitle("2024_01 계획")).toBe("2024_01 계획");
		expect(displayTitle("_앞뒤_")).toBe("앞뒤");
		expect(dateFromName("회의록12026-03-01")).toBeNull();
	});
});

describe("폴더 줄 세우기", () => {
	it("번호 붙은 폴더가 000부터 차례로, 그다음 나머지 이름순, 볼트 맨 위는 끝", () => {
		const list = ["100. notes", "800. Readwise", "400. Education & Ministry", "200. Projects", "700. Reference", "300. Sermons", "500. Writings", "Hermes", "", "Openclaw", "000. inbox", "600. Personal & Family", "900. Settings", "가족"];
		expect(list.slice().sort(compareFolders)).toEqual([
			"000. inbox",
			"100. notes",
			"200. Projects",
			"300. Sermons",
			"400. Education & Ministry",
			"500. Writings",
			"600. Personal & Family",
			"700. Reference",
			"800. Readwise",
			"900. Settings",
			// 번호 없는 폴더는 이름순 — 한국어 차례에서는 한글이 영문보다 앞이다
			"가족",
			"Hermes",
			"Openclaw",
			"",
		]);
	});

	it("번호는 숫자 크기로 견준다(2가 10보다 앞)", () => {
		expect(["10. 열", "2. 둘", "1. 하나"].sort(compareFolders)).toEqual(["1. 하나", "2. 둘", "10. 열"]);
	});
});
