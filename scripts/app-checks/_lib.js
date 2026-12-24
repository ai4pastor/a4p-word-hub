// 확인 스크립트들이 함께 쓰는 도우미 — app-check.mjs가 각 확인 앞에 붙여 한 파일로 돌린다.
const H = (() => {
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const waitFor = async (fn, ms = 10000) => {
		const t = Date.now();
		while (Date.now() - t < ms) {
			const v = await fn();
			if (v) return v;
			await sleep(100);
		}
		return null;
	};
	const plugin = app.plugins.plugins["a4p-word-hub"];
	const checks = [];
	/** 이 확인이 연 허브 화면 · 우리가 닫았는가 — 도중에 밖에서 닫히면(같은 볼트를 쓰는 다른 작업) 그 뒤 결과는 믿을 수 없다 */
	let opened = null;
	let closedByUs = false;
	const DIR = "A4P WORD 허브 시험/확인용";
	const TEMPLATE = "A4P 허브 시험용 분류 템플릿.md";
	const note = (name) => `${DIR}/${name}.md`;
	const read = (path) => app.vault.adapter.read(path);
	return {
		sleep,
		waitFor,
		plugin,
		DIR,
		note,
		read,
		file: (path) => app.vault.getAbstractFileByPath(path),
		/** 확인 한 줄 — ok가 거짓이면 그 확인은 실패 */
		check(name, ok, detail) {
			checks.push({ name, ok: !!ok, detail });
			return !!ok;
		},
		/** 시험 노트가 볼트와 색인에 잡힐 때까지 */
		async ready(names) {
			await plugin.store.ensureReady();
			const paths = names.map(note);
			const ok = await waitFor(() => paths.every((p) => app.vault.getAbstractFileByPath(p) && plugin.store.index.get(p)), 8000);
			checks.push({ name: "시험 노트가 있다(없으면 scripts/seed-test-notes.mjs)", ok: !!ok, detail: ok ? undefined : paths.filter((p) => !app.vault.getAbstractFileByPath(p)) });
			return !!ok;
		},
		/** 시험용 분류 템플릿(AI를 부르지 않음) — Templater의 템플릿 폴더에서 찾는다 */
		mockTemplate() {
			const f = app.vault.getMarkdownFiles().find((x) => x.name === TEMPLATE);
			return f ? f.path : null;
		},
		async openHub(view = "list") {
			if (plugin.modals.size === 0) plugin.openModal();
			await waitFor(() => plugin.store.state === "ready" && document.querySelector(".a4p-hub-modal"));
			const ui = Array.from(plugin.modals)[0].ui;
			opened = ui;
			closedByUs = false;
			if (plugin.session.view !== view) {
				plugin.session.view = view;
				ui.reload();
				await sleep(500);
			}
			return ui;
		},
		/** 허브가 띄운 작은 창들을 닫는다(쓰지 않고 닫기) — 확인이 중간에 멈춰도 창이 남지 않게 */
		async closeModals() {
			const sel = ".modal.a4p-hub-multi, .modal.a4p-hub-propmodal, .modal.a4p-hub-trash, .modal.a4p-hub-classify, .modal.a4p-hub-bulk, .modal.a4p-hub-name, .modal.a4p-hub-help, .modal.a4p-hub-favmodal";
			for (let i = 0; i < 8 && document.querySelector(sel); i++) {
				const m = document.querySelector(sel);
				if (m.classList.contains("a4p-hub-classify")) plugin.classifying?.abort();
				else if (m.classList.contains("a4p-hub-trash")) m.querySelector(".a4p-hub-bulk-foot button")?.click();
				else m.closest(".modal-container")?.querySelector(".modal-bg")?.click();
				await sleep(150);
			}
		},
		closeHub() {
			closedByUs = true;
			for (const m of Array.from(plugin.modals)) m.close();
			plugin.session.last = null;
		},
		/** 바뀔 내용 미리보기 창(BulkModal)의 줄들 */
		bulkRows() {
			return Array.from(document.querySelectorAll(".modal.a4p-hub-bulk:not(.a4p-hub-classify):not(.a4p-hub-multi):not(.a4p-hub-propmodal):not(.a4p-hub-trash) .a4p-hub-bulk-row")).map((row) => ({
				name: row.querySelector(".a4p-hub-bulk-name")?.textContent,
				changes: Array.from(row.querySelectorAll(".a4p-hub-bulk-change")).map((c) => Array.from(c.children).map((x) => x.textContent).join(" ")),
			}));
		},
		async applyBulk() {
			const btn = await waitFor(() => document.querySelector(".modal.a4p-hub-bulk:not(.a4p-hub-classify):not(.a4p-hub-multi):not(.a4p-hub-propmodal):not(.a4p-hub-trash) .a4p-hub-bulk-foot .mod-cta"), 5000);
			if (!btn) return false;
			btn.click();
			await waitFor(() => !plugin.writer.isBusy && !document.querySelector(".modal.a4p-hub-bulk"), 10000);
			await sleep(900);
			return true;
		},
		async undo(times = 1) {
			for (let i = 0; i < times; i++) {
				await plugin.actions.undo();
				await sleep(800);
			}
		},
		done(extra = {}) {
			// 허브 창이 도중에 밖에서 닫혔으면 알린다 — 그때의 실패는 플러그인이 아니라 간섭 탓이다(다시 돌린다)
			if (opened && !closedByUs && !opened.rootEl?.isConnected) checks.push({ name: "허브 창이 끝까지 열려 있었다(밖에서 닫혔다 — 같은 볼트를 쓰는 다른 작업이 있으면 다시 돌린다)", ok: false });
			return JSON.stringify({ ok: checks.every((c) => c.ok), checks, ...extra });
		},
	};
})();
