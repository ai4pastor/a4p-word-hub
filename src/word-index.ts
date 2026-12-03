import { AXES, AxisId, PropertyNames } from "./types";
import { Frontmatter, parseValue, readRawValues, readTags } from "./values";
import { dateFromName, dateFromProperty, dateFromTime } from "./note-meta";
import { isUnder, linkName, nfc, parentOf, topOf } from "./text";

/**
 * WORD 색인 — 노트마다 네 축의 값과 태그를 담아 둔다. 옵시디언에 기대지 않는다(노드에서 시험).
 * 노트의 머리말이 단일 진실이고, 색인은 언제든 다시 만들 수 있는 사본이다.
 */

export interface NoteInput {
	path: string;
	basename: string;
	mtime: number;
	ctime: number;
	frontmatter: Frontmatter | null | undefined;
}

export interface NoteRecord {
	path: string;
	/** 파일 이름(확장자 없음) */
	name: string;
	/** 목록에 보일 제목 — 앞머리 날짜를 뗀 이름 */
	title: string;
	/** 찾기용 소문자 이름 */
	lower: string;
	folder: string;
	/** 맨 위 폴더("" = 볼트 바로 아래) */
	top: string;
	/** "YYYY-MM-DD" — 파일 이름 › 속성(date·created) › 고친 날 */
	date: string;
	/** 날짜를 고친 날에서 가져왔으면 true(파일 이름·속성에 날짜가 없음) */
	dateGuessed: boolean;
	year: number;
	mtime: number;
	/** 축별 값 이름(링크 대상) */
	values: Record<AxisId, string[]>;
	/** 축별 링크가 아닌 글 */
	plain: Record<AxisId, string[]>;
	/** 축 속성 줄이 머리말에 있는가(값이 비어 있어도) */
	hasKey: Record<AxisId, boolean>;
	tags: string[];
	/** 네 축 중 하나라도 값이 있는가 */
	anyWord: boolean;
}

const DATE_KEYS = ["date", "created", "날짜", "작성일"];

function empty4<T>(make: () => T): Record<AxisId, T> {
	return { W: make(), O: make(), R: make(), D: make() };
}

export function buildRecord(input: NoteInput, props: PropertyNames): NoteRecord {
	const fm = input.frontmatter ?? null;
	const name = nfc(input.basename);
	const path = nfc(input.path);
	const values = empty4(() => [] as string[]);
	const plain = empty4(() => [] as string[]);
	const hasKey = empty4(() => false);
	let anyWord = false;

	for (const axis of AXES) {
		const key = props[axis];
		if (!fm || !key || !(key in fm)) continue;
		hasKey[axis] = true;
		for (const raw of readRawValues(fm, key)) {
			const p = parseValue(raw);
			if (p.isLink && p.target) {
				const v = linkName(p.target);
				if (v && !values[axis].includes(v)) values[axis].push(v);
			} else {
				const t = nfc(raw.trim());
				if (t) plain[axis].push(t);
			}
		}
		if (values[axis].length > 0 || plain[axis].length > 0) anyWord = true;
	}

	const fromName = dateFromName(name);
	let date = fromName?.date ?? null;
	if (!date && fm) {
		for (const k of DATE_KEYS) {
			date = dateFromProperty(fm[k]);
			if (date) break;
		}
	}
	const dateGuessed = !date;
	if (!date) date = dateFromTime(input.mtime || input.ctime || 0);

	const tags = fm ? readTags(fm, props.tags).map(nfc) : [];
	const title = fromName && fromName.rest.trim() ? fromName.rest.trim() : name;

	return {
		path,
		name,
		title,
		lower: name.toLowerCase(),
		folder: parentOf(path),
		top: topOf(path),
		date,
		dateGuessed,
		year: Number(date.slice(0, 4)),
		mtime: input.mtime,
		values,
		plain,
		hasKey,
		tags: Array.from(new Set(tags)),
		anyWord,
	};
}

export class WordIndex {
	private records = new Map<string, NoteRecord>();
	private listCache: NoteRecord[] | null = null;
	private wordCache: NoteRecord[] | null = null;
	/** 바뀔 때마다 오른다 — 화면이 다시 그릴지 판단하는 데 쓴다 */
	version = 0;

	get size(): number {
		return this.records.size;
	}

	get(path: string): NoteRecord | undefined {
		return this.records.get(path);
	}

	set(rec: NoteRecord): void {
		this.records.set(rec.path, rec);
		this.touch();
	}

	remove(path: string): boolean {
		const had = this.records.delete(path);
		if (had) this.touch();
		return had;
	}

	/** 폴더가 지워졌을 때 — 그 아래 노트를 모두 뺀다 */
	removeUnder(folder: string): number {
		let n = 0;
		for (const p of Array.from(this.records.keys())) {
			if (isUnder(p, folder)) {
				this.records.delete(p);
				n++;
			}
		}
		if (n > 0) this.touch();
		return n;
	}

	clear(): void {
		this.records.clear();
		this.touch();
	}

	list(): NoteRecord[] {
		if (!this.listCache) this.listCache = Array.from(this.records.values());
		return this.listCache;
	}

	/** 네 축 중 하나라도 값이 있는 노트 — 허브가 평소에 보는 범위 */
	listWord(): NoteRecord[] {
		if (!this.wordCache) this.wordCache = this.list().filter((r) => r.anyWord);
		return this.wordCache;
	}

	/** 값 이름 → 축별로 쓰인 노트 수. 이모지도 폴더도 없는 값 노트의 축을 정할 때 쓴다 */
	usage(): Map<string, Record<AxisId, number>> {
		const out = new Map<string, Record<AxisId, number>>();
		for (const rec of this.records.values()) {
			for (const axis of AXES) {
				for (const v of rec.values[axis]) {
					let u = out.get(v);
					if (!u) out.set(v, (u = { W: 0, O: 0, R: 0, D: 0 }));
					u[axis]++;
				}
			}
		}
		return out;
	}

	private touch(): void {
		this.listCache = null;
		this.wordCache = null;
		this.version++;
	}
}

/** usage() 결과에서 값이 가장 많이 쓰인 축 */
export function dominantAxis(u: Record<AxisId, number> | undefined): AxisId | null {
	if (!u) return null;
	let best: AxisId | null = null;
	let max = 0;
	for (const axis of AXES) {
		if (u[axis] > max) {
			max = u[axis];
			best = axis;
		}
	}
	return best;
}
