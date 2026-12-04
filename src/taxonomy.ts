import { AXES, AxisId, AxisMarkers, DEFAULT_MARKERS, Taxonomy, ValueEntry } from "./types";
import { bareOf, compareKo, isUnder, nfc, normalizeFolder, stripVariation } from "./text";

/**
 * PKM 폴더(값마다 노트 하나)를 읽어 분류 값 목록을 만든다. 노트가 단일 진실 — 복사본을 두지 않는다.
 *
 * 값 노트가 어느 축인지는 차례로 판정한다:
 *   ① 이름 앞 기호   📖·📩 = World, 🏷️ = Outcome, 📝 = Route, 🔖 = D
 *   ② 하위 폴더 이름  World · Outcome · Route · Doctrine(Discipline)이 든 폴더
 *   ③ 실제로 쓰인 속성 노트들이 그 값을 어느 속성에 적었는가(usage)
 * 셋 다 아니면 값 노트가 아니다(인물 노트·대시보드 등) — 건너뛴다.
 */

export interface PkmFile {
	/** 볼트 기준 경로 */
	path: string;
	/** 확장자를 뗀 파일 이름 */
	basename: string;
}

export interface TaxonomyOptions {
	markers?: AxisMarkers;
	/** ③ 값 이름 → 가장 많이 쓰인 축. 없으면 ①②만 */
	usage?: (value: string) => AxisId | null;
}

const ROUTE_ORDER = ["입력", "작업", "완료", "기록"];

export function emptyTaxonomy(): Taxonomy {
	const rec = <T>(make: () => T): Record<AxisId, T> => ({ W: make(), O: make(), R: make(), D: make() });
	return {
		entries: rec(() => [] as ValueEntry[]),
		byValue: rec(() => new Map<string, ValueEntry>()),
		byBare: rec(() => new Map<string, ValueEntry>()),
		groups: rec(() => [] as string[]),
		groupEntries: new Map(),
		axisOf: new Map(),
		canon: null,
	};
}

/** ① 이름 앞 기호로 축 판정 */
export function markerAxis(name: string, markers: AxisMarkers = DEFAULT_MARKERS): { axis: AxisId; isGroup: boolean } | null {
	const n = stripVariation(name);
	const starts = (list: string[]) => list.some((m) => m && n.startsWith(stripVariation(m)));
	if (starts(markers.group)) return { axis: "W", isGroup: true };
	if (starts(markers.W)) return { axis: "W", isGroup: false };
	if (starts(markers.O)) return { axis: "O", isGroup: false };
	if (starts(markers.R)) return { axis: "R", isGroup: false };
	if (starts(markers.D)) return { axis: "D", isGroup: false };
	return null;
}

/** ② PKM 폴더 아래 하위 폴더 이름으로 축 판정. relDir은 PKM 폴더 기준 폴더 경로("" = 바로 아래) */
export function folderAxis(relDir: string): AxisId | null {
	for (const seg of relDir.split("/")) {
		const s = seg.toLowerCase();
		if (!s) continue;
		if (s.includes("world")) return "W";
		if (s.includes("outcome")) return "O";
		if (s.includes("route")) return "R";
		if (s.includes("doctrine") || s.includes("discipline")) return "D";
	}
	return null;
}

/** World 값의 세 자리 번호. "201 청소년부 설교" → "201" */
export function codeOf(bare: string): string | null {
	const m = bare.match(/^(\d{3})(?=\D|$)/);
	return m ? m[1] : null;
}

function routeRank(bare: string): number {
	const i = ROUTE_ORDER.indexOf(bare);
	return i === -1 ? ROUTE_ORDER.length : i;
}

export function buildTaxonomy(files: PkmFile[], root: string, opts: TaxonomyOptions = {}): Taxonomy {
	const tax = emptyTaxonomy();
	const markers = opts.markers ?? DEFAULT_MARKERS;
	const base = normalizeFolder(root);
	if (!base) return tax;

	const groupNotes: ValueEntry[] = [];
	const sorted = files
		.map((f) => ({ path: nfc(f.path), basename: nfc(f.basename) }))
		.filter((f) => isUnder(f.path, base))
		// 같은 이름이 둘이면 얕은 경로가 이긴다
		.sort((a, b) => a.path.split("/").length - b.path.split("/").length || compareKo(a.path, b.path));

	for (const f of sorted) {
		const rel = f.path.slice(base.length + 1);
		const slash = rel.lastIndexOf("/");
		const relDir = slash >= 0 ? rel.slice(0, slash) : "";
		const byMarker = markerAxis(f.basename, markers);
		const axis = byMarker?.axis ?? folderAxis(relDir) ?? opts.usage?.(f.basename) ?? null;
		if (!axis) continue;
		if (tax.axisOf.has(f.basename)) continue;

		const bare = bareOf(f.basename);
		const code = axis === "W" ? codeOf(bare) : null;
		// 기호가 없어도 「200 …」처럼 00으로 끝나는 번호는 대분류로 본다
		const isGroup = byMarker ? byMarker.isGroup : axis === "W" && !!code && code.endsWith("00");
		const entry: ValueEntry = { axis, value: f.basename, bare, group: "", path: f.path, isGroup, code };
		tax.axisOf.set(entry.value, axis);
		if (isGroup) groupNotes.push(entry);
		else tax.entries[axis].push(entry);
	}

	// World: 번호 백의 자리로 대분류와 짝짓는다 (201 → 200)
	const groupByCode = new Map<string, ValueEntry>();
	for (const g of groupNotes) if (g.code && !groupByCode.has(g.code)) groupByCode.set(g.code, g);
	const groupOrder = new Map<string, string>();
	for (const e of tax.entries.W) {
		if (!e.code) continue;
		const hundred = e.code[0] + "00";
		const note = groupByCode.get(hundred);
		e.group = note ? note.value : hundred;
		groupOrder.set(e.group, hundred);
	}
	for (const g of groupNotes) {
		tax.groupEntries.set(g.value, g);
		if (g.code && !groupOrder.has(g.value)) groupOrder.set(g.value, g.code);
	}
	tax.groups.W = Array.from(groupOrder.entries())
		.sort((a, b) => compareKo(a[1], b[1]) || compareKo(a[0], b[0]))
		.map(([name]) => name);

	tax.entries.W.sort((a, b) => compareKo(a.code ?? "999", b.code ?? "999") || compareKo(a.bare, b.bare));
	tax.entries.O.sort((a, b) => compareKo(a.bare, b.bare));
	tax.entries.R.sort((a, b) => routeRank(a.bare) - routeRank(b.bare) || compareKo(a.bare, b.bare));
	tax.entries.D.sort((a, b) => compareKo(a.bare, b.bare));

	for (const axis of AXES) {
		for (const e of tax.entries[axis]) {
			tax.byValue[axis].set(e.value, e);
			if (e.bare && !tax.byBare[axis].has(e.bare)) tax.byBare[axis].set(e.bare, e);
		}
	}
	return tax;
}

export function countEntries(tax: Taxonomy): Record<AxisId, number> {
	return { W: tax.entries.W.length, O: tax.entries.O.length, R: tax.entries.R.length, D: tax.entries.D.length };
}

export function totalEntries(tax: Taxonomy): number {
	return AXES.reduce((n, a) => n + tax.entries[a].length, 0);
}

/** 검증 단추에 보여 줄 한 줄 요약. 예: "W 영역 9 · 값 69 · O 9 · R 4 · D 179" */
export function describeTaxonomy(tax: Taxonomy): string {
	const c = countEntries(tax);
	const w = tax.groups.W.length > 0 ? `W 영역 ${tax.groups.W.length} · 값 ${c.W}` : `W ${c.W}`;
	return `${w} · O ${c.O} · R ${c.R} · D ${c.D}`;
}

/** 값 이름으로 찾기 — 묶음 노트(📖)도 찾는다 */
export function findEntry(tax: Taxonomy, value: string): ValueEntry | undefined {
	const axis = tax.axisOf.get(value);
	if (!axis) return undefined;
	return tax.byValue[axis].get(value) ?? tax.groupEntries.get(value);
}

/**
 * 사람이 친 글자를 값으로 맞춘다: 이름 그대로 → 기호 뗀 이름 → World 번호 → 앞부분 일치 → 포함.
 * 맞는 값이 없으면 undefined.
 */
export function resolveValue(tax: Taxonomy, axis: AxisId, query: string): ValueEntry | undefined {
	const q = nfc(query.trim());
	if (!q) return undefined;
	const exact = tax.byValue[axis].get(q) ?? tax.byBare[axis].get(q) ?? tax.byBare[axis].get(bareOf(q));
	if (exact) return exact;
	const list = tax.entries[axis];
	const lower = bareOf(q).toLowerCase() || q.toLowerCase();
	if (axis === "W" && /^\d{3}$/.test(lower)) {
		const byCode = list.find((e) => e.code === lower);
		if (byCode) return byCode;
		for (const g of tax.groupEntries.values()) if (g.code === lower) return g;
	}
	const starts = list.filter((e) => e.bare.toLowerCase().startsWith(lower));
	if (starts.length > 0) return starts.sort((a, b) => a.bare.length - b.bare.length)[0];
	const has = list.filter((e) => e.bare.toLowerCase().includes(lower));
	if (has.length > 0) return has.sort((a, b) => a.bare.length - b.bare.length)[0];
	return undefined;
}
