/** 시험용 옵시디언 대역 — writer · store가 쓰는 것만 흉내 낸다. */
import { parse } from "yaml";

export function parseYaml(text: string): unknown {
	return parse(text);
}

export class TAbstractFile {
	path = "";
	name = "";
	parent: TFolder | null = null;
}

export class TFile extends TAbstractFile {
	basename = "";
	extension = "md";
	stat = { mtime: 0, ctime: 0, size: 0 };

	constructor(path = "") {
		super();
		this.move(path);
	}

	move(path: string): void {
		this.path = path;
		this.name = path.slice(path.lastIndexOf("/") + 1);
		const dot = this.name.lastIndexOf(".");
		this.basename = dot > 0 ? this.name.slice(0, dot) : this.name;
		this.extension = dot > 0 ? this.name.slice(dot + 1) : "";
	}
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];

	constructor(path = "") {
		super();
		this.path = path;
		this.name = path.slice(path.lastIndexOf("/") + 1);
	}

	isRoot(): boolean {
		return this.path === "" || this.path === "/";
	}
}

export class Notice {
	static shown: string[] = [];

	constructor(public message: string) {
		Notice.shown.push(message);
	}

	setMessage(message: string): this {
		this.message = message;
		return this;
	}

	hide(): void {}
}

export class MarkdownView {}

export class Plugin {}

type Handler = (...args: unknown[]) => unknown;

export interface EventRef {
	name: string;
	cb: Handler;
}

export class Events {
	private handlers = new Map<string, Handler[]>();

	on(name: string, cb: Handler): EventRef {
		const list = this.handlers.get(name) ?? [];
		list.push(cb);
		this.handlers.set(name, list);
		return { name, cb };
	}

	off(name: string, cb: Handler): void {
		this.handlers.set(name, (this.handlers.get(name) ?? []).filter((h) => h !== cb));
	}

	offref(ref: EventRef): void {
		this.off(ref.name, ref.cb);
	}

	trigger(name: string, ...args: unknown[]): void {
		for (const h of (this.handlers.get(name) ?? []).slice()) h(...args);
	}
}
