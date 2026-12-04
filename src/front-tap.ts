import type { App, TFile } from "obsidian";
import { Frontmatter } from "./values";

/**
 * 템플릿이 노트에 쓰려는 속성을 「제안」으로 받아 두는 장치.
 *
 * 분류 템플릿은 끝에서 `app.fileManager.processFrontMatter(노트, fn)`으로 속성을 직접 쓴다.
 * 허브는 미리보기 → 적용 → 되돌리기를 지켜야 하므로, 템플릿을 돌리는 동안 **그 노트로 가는 쓰기만** 받아서
 * 복사본에 적용해 두고(노트는 그대로) 무엇을 쓰려 했는지 돌려준다.
 *
 * - 다른 노트로 가는 쓰기 · 허브 자신의 쓰기(ownWrite)는 그대로 지나간다.
 * - 받는 중인 노트가 없으면 끼운 함수를 걷어 낸다. 그새 다른 플러그인이 위에 덧씌웠으면 걷지 않고
 *   지나가기만 하는 함수로 남긴다(남의 함수를 지우지 않는다).
 * - 템플릿이 늦게 끝나도(시간 넘김) 그 노트의 받기는 템플릿이 끝날 때까지 열어 둔다 — 늦은 쓰기가 노트에 닿지 않게.
 *   플러그인이 꺼질 때도 같다: 아직 도는 템플릿이 있으면 받기를 남겨 두고, 템플릿이 끝나면(close) 스스로 걷힌다.
 */

const OWN = Symbol("a4p-word-hub-own-write");

type FmFn = (fm: Frontmatter) => void | Promise<void>;
type ProcessFn = (file: TFile, fn: FmFn, options?: unknown) => Promise<void>;

/** 허브가 직접 쓰는 콜백에 표시를 단다 — 받기 중인 노트라도 그대로 쓴다 */
export function ownWrite<T extends FmFn>(fn: T): T {
	(fn as unknown as Record<symbol, boolean>)[OWN] = true;
	return fn;
}

export interface Tap {
	path: string;
	/** 템플릿을 돌리기 전 머리말(복사본) */
	base: Frontmatter;
	/** 템플릿이 쓰려던 내용이 적용된 머리말(복사본) */
	work: Frontmatter;
	/** 템플릿이 속성 쓰기를 부른 횟수 */
	calls: number;
}

function clone<T>(v: T): T {
	return JSON.parse(JSON.stringify(v ?? {})) as T;
}

export class FrontTap {
	private taps = new Map<string, Tap>();
	private wrapper: ProcessFn | null = null;
	private original: ProcessFn | null = null;
	private hadOwn = false;

	constructor(private app: App) {}

	get active(): boolean {
		return this.taps.size > 0;
	}

	has(path: string): boolean {
		return this.taps.has(path);
	}

	/** 그 노트로 가는 속성 쓰기를 받기 시작한다 */
	open(path: string, base: Frontmatter): Tap {
		const tap: Tap = { path, base: clone(base), work: clone(base), calls: 0 };
		this.taps.set(path, tap);
		this.install();
		return tap;
	}

	close(path: string): void {
		this.taps.delete(path);
		if (this.taps.size === 0) this.uninstall();
	}

	/**
	 * 플러그인이 꺼질 때. 받는 노트가 없으면 끼운 함수를 걷는다.
	 * 아직 도는 템플릿이 있으면 그대로 둔다 — 여기서 놓으면 늦게 온 쓰기가 미리보기 없이 노트에 닿는다.
	 */
	dispose(): void {
		if (this.taps.size === 0) this.uninstall();
	}

	private get holder(): Record<string, unknown> {
		return this.app.fileManager as unknown as Record<string, unknown>;
	}

	private install(): void {
		if (this.wrapper) return;
		const holder = this.holder;
		const original = holder.processFrontMatter as ProcessFn;
		if (typeof original !== "function") return;
		this.hadOwn = Object.prototype.hasOwnProperty.call(holder, "processFrontMatter");
		this.original = original;
		const taps = this.taps;
		const wrapper: ProcessFn = function (this: unknown, file, fn, options) {
			const tap = file && typeof file.path === "string" ? taps.get(file.path) : undefined;
			if (tap && typeof fn === "function" && !(fn as unknown as Record<symbol, boolean>)[OWN]) {
				return Promise.resolve()
					.then(() => fn(tap.work))
					.then(() => {
						tap.calls++;
					});
			}
			return original.call(this, file, fn, options);
		};
		this.wrapper = wrapper;
		holder.processFrontMatter = wrapper;
	}

	private uninstall(): void {
		const wrapper = this.wrapper;
		if (!wrapper) return;
		const holder = this.holder;
		// 그새 다른 플러그인이 위에 덧씌웠으면 그대로 둔다 — 받는 노트가 없으니 지나가기만 한다
		if (holder.processFrontMatter === wrapper) {
			if (this.hadOwn) holder.processFrontMatter = this.original;
			else delete holder.processFrontMatter;
		}
		this.wrapper = null;
		this.original = null;
	}
}
