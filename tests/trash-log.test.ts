import { describe, expect, it } from "vitest";
import { noteNameProblem, pickNext, TrashLog, TrashedNote } from "../src/trash-log";

const note = (path: string, data = "글"): TrashedNote => ({ path, data, ctime: 1, mtime: 2 });

describe("TrashLog — 휴지통으로 옮긴 노트 기억", () => {
	it("가장 나중 묶음부터 되살린다", () => {
		const log = new TrashLog();
		expect(log.count).toBe(0);
		expect(log.last()).toBeNull();
		log.push([note("a.md")], 10);
		log.push([note("b.md"), note("c.md")], 20);
		expect(log.count).toBe(2);
		expect(log.last()?.at).toBe(20);
		log.settle();
		expect(log.last()?.notes.map((n) => n.path)).toEqual(["a.md"]);
		log.settle();
		expect(log.count).toBe(0);
		log.settle();
		expect(log.last()).toBeNull();
	});

	it("되살리지 못한 노트는 묶음에 남긴다", () => {
		const log = new TrashLog();
		log.push([note("a.md"), note("b.md"), note("c.md")]);
		log.settle([note("b.md")]);
		expect(log.last()?.notes.map((n) => n.path)).toEqual(["b.md"]);
		expect(log.count).toBe(1);
	});

	it("빈 묶음은 적지 않는다", () => {
		const log = new TrashLog();
		expect(log.push([])).toBe(false);
		expect(log.count).toBe(0);
	});

	it("묶음 하나가 한도를 넘으면 적지 않는다(앞의 묶음은 그대로)", () => {
		const log = new TrashLog(20, 10);
		expect(log.push([note("a.md", "1234")])).toBe(true);
		expect(log.push([note("b.md", "x".repeat(50))])).toBe(false);
		expect(log.last()?.notes[0].path).toBe("a.md");
	});

	it("모두 합쳐 한도를 넘으면 오래된 묶음부터 잊는다", () => {
		const log = new TrashLog(30, 10);
		log.push([note("a.md", "x".repeat(10))]);
		log.push([note("b.md", "x".repeat(10))]);
		log.push([note("c.md", "x".repeat(10))]);
		const left: string[] = [];
		while (log.last()) {
			left.push(log.last()!.notes[0].path);
			log.settle();
		}
		expect(left).toEqual(["c.md", "b.md"]);
	});

	it("묶음 수가 한도를 넘으면 오래된 것부터 잊는다", () => {
		const log = new TrashLog(1000, 2);
		log.push([note("a.md")]);
		log.push([note("b.md")]);
		log.push([note("c.md")]);
		log.settle();
		log.settle();
		expect(log.last()).toBeNull();
	});

	it("적은 뒤에 밖에서 목록을 바꿔도 기억은 그대로", () => {
		const log = new TrashLog();
		const notes = [note("a.md")];
		log.push(notes);
		notes.push(note("b.md"));
		expect(log.count).toBe(1);
	});
});

describe("pickNext — 줄을 치운 뒤 갈 곳", () => {
	const order = ["a", "b", "c", "d"];

	it("치운 줄 바로 아래의 남는 줄", () => {
		expect(pickNext(order, new Set(["b"]), "b")).toBe("c");
		expect(pickNext(order, new Set(["b", "c"]), "b")).toBe("d");
	});

	it("아래에 남는 줄이 없으면 위쪽", () => {
		expect(pickNext(order, new Set(["d"]), "d")).toBe("c");
		expect(pickNext(order, new Set(["c", "d"]), "c")).toBe("b");
	});

	it("지금 줄이 남으면 그대로", () => {
		expect(pickNext(order, new Set(["a"]), "c")).toBe("c");
	});

	it("다 치웠거나 지금 줄이 없으면 null", () => {
		expect(pickNext(order, new Set(order), "b")).toBeNull();
		expect(pickNext(order, new Set(["a"]), null)).toBeNull();
		expect(pickNext(order, new Set(["a"]), "없는 줄")).toBeNull();
	});
});

describe("noteNameProblem — 노트 이름", () => {
	it("빈 이름 · 같은 이름 · 못 쓰는 글자를 막는다", () => {
		expect(noteNameProblem("", "가")).toContain("적어");
		expect(noteNameProblem("가", "가")).toContain("같습니다");
		expect(noteNameProblem("가/나", "가")).toContain("/");
		expect(noteNameProblem("가#나", "가")).toContain("#");
		expect(noteNameProblem("가[나]", "가")).toContain("[");
		expect(noteNameProblem(".숨김", "가")).toContain("점");
		expect(noteNameProblem("끝.", "가")).toContain("점");
		expect(noteNameProblem("가".repeat(201), "가")).toContain("깁니다");
	});

	it("보통 이름은 통과", () => {
		expect(noteNameProblem("2026-12-10 새 이름 (고침)", "옛 이름")).toBeNull();
		expect(noteNameProblem("요3_16", "요3_15")).toBeNull();
	});
});
