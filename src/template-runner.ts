import { parseYaml, TFile } from "obsidian";
import { Proposal, readProposal, scanTemplate, TemplateScan } from "./classify";
import type WordHubPlugin from "./main";
import { nfc } from "./text";
import { Frontmatter } from "./values";

/**
 * 분류 템플릿 실행 — Templater로 템플릿을 노트 하나에 돌리고, 템플릿이 쓰려던 속성을 제안으로 받는다.
 *
 * 허브는 밖으로 아무것도 보내지 않는다. 밖으로 나가는 요청(AI 서비스 등)이 있다면 그것은 사용자가 고른
 * 템플릿이 하는 일이고, 열쇠도 템플릿 안에 있다. 그래서 실행 전에 템플릿에 적힌 주소를 보여 주고 확인받는다.
 *
 * Templater에는 「다른 노트를 대상으로 템플릿 실행」의 공개 API가 없어 내부 함수를 쓴다
 * (create_running_config · read_and_parse_template — 시작 템플릿을 돌릴 때 Templater가 쓰는 길과 같다).
 * 함수가 없으면(판이 다르면) 실행하지 않고 알린다.
 */

interface TemplaterCore {
	create_running_config(template: TFile, target: TFile, runMode: number): unknown;
	read_and_parse_template(config: unknown): Promise<string>;
	start_templater_task?(path: string): void;
	end_templater_task?(path: string): Promise<void>;
}

/** Templater의 RunMode.AppendActiveFile — 「템플릿 넣기」와 같은 방식 */
const RUN_MODE = 1;
const TIMEOUT_MS = 120_000;

export interface RunnerStatus {
	ok: boolean;
	/** 실행할 수 없는 까닭(사람에게 보일 글) */
	reason: string;
	template: TFile | null;
}

export interface RunResult {
	file: TFile;
	/** 템플릿이 쓰려던 속성. 속성 쓰기를 부르지 않았으면 null */
	proposal: Proposal | null;
	/** 실행 중에 뜬 알림 글(템플릿이 띄운 것) */
	notices: string[];
	error: string | null;
	/** 템플릿이 노트를 직접 고쳤다 — 허브가 받지 못한 쓰기 */
	wroteDirectly: boolean;
	/** 템플릿이 제때 끝나지 않았다 — 끝날 때까지 다음 노트를 돌리면 안 된다 */
	timedOut?: boolean;
}

function readFrontmatter(content: string): Frontmatter {
	const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
	if (!m) return {};
	try {
		const parsed = parseYaml(m[1]) as unknown;
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Frontmatter) : {};
	} catch {
		return {};
	}
}

export class TemplateRunner {
	private running = false;

	constructor(private plugin: WordHubPlugin) {}

	private get app() {
		return this.plugin.app;
	}

	get isRunning(): boolean {
		return this.running;
	}

	/** 설정에 적힌 템플릿 경로(.md를 빼고 적어도 찾는다) */
	templateFile(path = this.plugin.settings.classifyTemplate): TFile | null {
		const p = nfc(path.trim());
		if (!p) return null;
		for (const candidate of [p, `${p}.md`]) {
			const f = this.app.vault.getAbstractFileByPath(candidate);
			if (f instanceof TFile && f.extension === "md") return f;
		}
		return null;
	}

	private templater(): TemplaterCore | null {
		const plugins = (this.app as unknown as { plugins?: { plugins?: Record<string, { templater?: unknown }> } }).plugins;
		const core = plugins?.plugins?.["templater-obsidian"]?.templater as Partial<TemplaterCore> | undefined;
		if (!core || typeof core.create_running_config !== "function" || typeof core.read_and_parse_template !== "function") return null;
		return core as TemplaterCore;
	}

	templaterInstalled(): boolean {
		const plugins = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins;
		return !!plugins?.plugins?.["templater-obsidian"];
	}

	status(path = this.plugin.settings.classifyTemplate): RunnerStatus {
		if (!path.trim()) return { ok: false, reason: "분류 템플릿을 아직 고르지 않았습니다 — 설정 → A4P WORD 허브 → 「분류 템플릿」.", template: null };
		const template = this.templateFile(path);
		if (!template) return { ok: false, reason: `분류 템플릿 「${path}」를 볼트에서 찾지 못했습니다.`, template: null };
		if (!this.templaterInstalled()) return { ok: false, reason: "Templater 플러그인이 켜져 있어야 템플릿을 실행할 수 있습니다.", template };
		if (!this.templater()) return { ok: false, reason: "이 판의 Templater에서는 템플릿을 실행하는 길을 찾지 못했습니다. Templater를 최신으로 올려 주세요.", template };
		return { ok: true, reason: "", template };
	}

	async scan(template: TFile): Promise<TemplateScan> {
		return scanTemplate(await this.app.vault.cachedRead(template));
	}

	/** 실행 중에 뜨는 알림을 모으고 화면에서는 숨긴다(노트마다 같은 알림이 쌓이지 않게) */
	private collectNotices(): { notices: string[]; stop: () => void } {
		const notices: string[] = [];
		const take = (el: Element) => {
			const list = el.matches(".notice") ? [el] : Array.from(el.querySelectorAll(".notice"));
			for (const n of list) {
				const text = (n.textContent ?? "").trim();
				if (text && !notices.includes(text)) notices.push(text);
				(n as HTMLElement).style.display = "none";
			}
		};
		const observer = new MutationObserver((records) => {
			for (const r of records) r.addedNodes.forEach((node) => node instanceof Element && take(node));
		});
		const docs = new Set<Document>([document, activeDocument]);
		for (const d of docs) observer.observe(d.body, { childList: true, subtree: true });
		return { notices, stop: () => observer.disconnect() };
	}

	/**
	 * 템플릿을 노트 하나에 돌린다. 노트에는 쓰지 않는다 — 템플릿이 쓰려던 속성만 받아 돌려준다.
	 * 한 번에 하나씩만 돌린다(Templater가 실행 상태를 하나만 들고 있다).
	 */
	async run(file: TFile, template: TFile): Promise<RunResult> {
		const result: RunResult = { file, proposal: null, notices: [], error: null, wroteDirectly: false };
		const core = this.templater();
		if (!core) {
			result.error = "Templater를 찾지 못했습니다.";
			return result;
		}
		if (this.running) {
			result.error = "앞의 실행이 아직 끝나지 않았습니다.";
			return result;
		}
		const tapper = this.plugin.frontTap;
		if (tapper.has(file.path)) {
			result.error = "이 노트는 앞서 돌린 템플릿이 아직 끝나지 않았습니다.";
			return result;
		}
		this.running = true;
		// 템플릿이 제때 안 끝나면 끝날 때까지 「실행 중」으로 둔다 — Templater는 실행 대상을 한 곳에 들고 있어,
		// 겹쳐 돌리면 늦게 끝난 템플릿의 tp.file.* 이 다음 노트를 가리킨다
		let release = true;
		const collected = this.collectNotices();
		try {
			await this.plugin.writer.saveIfOpen(file);
			const before = await this.app.vault.read(file);
			const tap = tapper.open(file.path, readFrontmatter(before));
			let settled = false;
			const work = (async () => {
				try {
					core.start_templater_task?.(file.path);
					const config = core.create_running_config(template, file, RUN_MODE);
					await core.read_and_parse_template(config);
				} catch (e) {
					result.error = `템플릿 실행 중 오류: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
				} finally {
					try {
						await core.end_templater_task?.(file.path);
					} catch (e) {
						console.error("A4P WORD 허브: Templater 마무리 중 오류", e);
					}
					settled = true;
					// 늦게 끝난 템플릿의 쓰기가 노트에 닿지 않도록, 받기는 템플릿이 끝난 뒤에야 놓는다
					tapper.close(file.path);
				}
			})();
			let timer = 0;
			const timeout = new Promise<void>((resolve) => {
				timer = window.setTimeout(resolve, TIMEOUT_MS);
			});
			await Promise.race([work, timeout]);
			window.clearTimeout(timer);
			if (!settled) {
				result.error = `템플릿이 ${Math.round(TIMEOUT_MS / 1000)}초 안에 끝나지 않았습니다.`;
				result.timedOut = true;
				release = false;
				void work.finally(() => {
					this.running = false;
				});
				return result;
			}
			if (tap.calls > 0) result.proposal = readProposal(tap.base, tap.work, this.plugin.settings.props);
			const after = await this.app.vault.read(file);
			result.wroteDirectly = after !== before;
		} catch (e) {
			result.error = `실행하지 못했습니다: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`;
		} finally {
			// 알림은 조금 늦게 붙기도 한다 — 한 박자 기다렸다가 모으기를 멈춘다
			await new Promise<void>((r) => window.setTimeout(r, 30));
			collected.stop();
			result.notices = collected.notices;
			if (release) this.running = false;
		}
		return result;
	}
}
