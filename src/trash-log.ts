/**
 * 휴지통으로 옮긴 노트를 「되살리기」 위한 기억 — 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * 옮기기 직전에 노트의 글과 날짜를 적어 두었다가, 되살릴 때 같은 자리에 같은 글로 다시 만든다.
 * 허브를 켜 둔 동안만 기억한다(파일로 남기지 않는다) — 옵시디언을 껐다 켠 뒤에는 휴지통에서 꺼내야 한다.
 */

export interface TrashedNote {
	/** 옮기기 전의 경로(볼트 기준 · 적힌 그대로) */
	path: string;
	data: string;
	ctime: number;
	mtime: number;
}

export interface TrashBatch {
	/** 옮긴 때 */
	at: number;
	notes: TrashedNote[];
}

/** 기억해 두는 글자 수의 한도 — 넘으면 오래된 묶음부터 잊는다 */
export const TRASH_LOG_CHARS = 30_000_000;
export const TRASH_LOG_BATCHES = 10;

function sizeOf(notes: TrashedNote[]): number {
	let n = 0;
	for (const it of notes) n += it.data.length + it.path.length;
	return n;
}

export class TrashLog {
	private batches: TrashBatch[] = [];

	constructor(
		private maxChars = TRASH_LOG_CHARS,
		private maxBatches = TRASH_LOG_BATCHES,
	) {}

	/**
	 * 방금 옮긴 묶음을 적는다. 이 묶음 하나가 한도를 넘으면 적지 않고 false
	 * (일부만 되살아나면 더 헷갈린다 — 그때는 휴지통에서 꺼내라고 알린다).
	 */
	push(notes: TrashedNote[], at = Date.now()): boolean {
		if (notes.length === 0) return false;
		if (sizeOf(notes) > this.maxChars) return false;
		this.batches.push({ at, notes: notes.slice() });
		while (this.batches.length > this.maxBatches) this.batches.shift();
		while (this.batches.length > 1 && this.batches.reduce((n, b) => n + sizeOf(b.notes), 0) > this.maxChars) this.batches.shift();
		return true;
	}

	/** 가장 나중에 옮긴 묶음 */
	last(): TrashBatch | null {
		return this.batches[this.batches.length - 1] ?? null;
	}

	/** 가장 나중 묶음을 잊는다(다 되살렸을 때) — left를 주면 그 노트들만 남긴다(되살리지 못한 것) */
	settle(left: TrashedNote[] = []): void {
		const last = this.batches[this.batches.length - 1];
		if (!last) return;
		if (left.length === 0) this.batches.pop();
		else last.notes = left.slice();
	}

	/** 지금 되살릴 수 있는 노트 수(가장 나중 묶음) */
	get count(): number {
		return this.last()?.notes.length ?? 0;
	}

	clear(): void {
		this.batches = [];
	}
}

/**
 * 줄을 치운 뒤 어디로 갈지 — 치운 줄 바로 아래의 남는 줄, 없으면 위쪽의 남는 줄.
 * 하나씩 읽으며 치울 때 손을 떼지 않고 다음 노트로 넘어가게 한다.
 */
export function pickNext(order: string[], gone: ReadonlySet<string>, from: string | null): string | null {
	if (!from) return null;
	const i = order.indexOf(from);
	if (i < 0) return null;
	if (!gone.has(from)) return from;
	for (let k = i + 1; k < order.length; k++) if (!gone.has(order[k])) return order[k];
	for (let k = i - 1; k >= 0; k--) if (!gone.has(order[k])) return order[k];
	return null;
}

/** 노트 이름으로 쓸 수 없는 까닭 — 괜찮으면 null. 겹치는 이름은 부르는 쪽에서 본다 */
export function noteNameProblem(name: string, current: string): string | null {
	if (!name) return "이름을 적어 주세요";
	if (name === current) return "지금 이름과 같습니다";
	const bad = name.match(/[\\/:#^|[\]<>"?*]/);
	if (bad) return `이름에 쓸 수 없는 글자가 있습니다: ${bad[0]}`;
	if (name.startsWith(".")) return "이름은 점(.)으로 시작할 수 없습니다";
	if (name.endsWith(".")) return "이름은 점(.)으로 끝날 수 없습니다";
	if (name.length > 200) return "이름이 너무 깁니다(200자까지)";
	return null;
}
