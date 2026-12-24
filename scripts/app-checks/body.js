// 본문에서 찾기 — 찾기 칸을 「본문」으로 바꾸거나 ⇧Enter · b:낱말 로 걸면 노트의 글 안에 그 낱말이 든 노트만 남는다
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	const NAMES = ["찾기 시험 가", "찾기 시험 나", "찾기 시험 값 없음"];
	if (!(await H.ready(NAMES))) return H.done();
	const [GA, NA, PLAIN] = NAMES.map(H.note);
	const WORD = "물푸레쪽지";
	const WORD2 = "은행나무편지";
	const saved = { filter: JSON.stringify(plugin.session.filter), recent: JSON.stringify(plugin.settings.recentFilters), back: plugin.history.back.slice(), fwd: plugin.history.fwd.slice() };
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const f = () => plugin.session.filter;
	const type = async (v) => {
		ui.inputEl.focus();
		ui.inputEl.value = v;
		ui.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
	};
	const key = (k, opts = {}) => {
		const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts });
		ui.inputEl.dispatchEvent(e);
		return e;
	};
	/** 본문을 다 읽고 화면이 따라올 때까지 */
	const settled = async () => {
		await sleep(150);
		await waitFor(() => !ui.bodyRun, 60000);
		await sleep(350);
	};
	const paths = () => ui.sorted.map((r) => r.path).sort();
	const same = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
	const bodyChips = () => Array.from(modal.querySelectorAll(".a4p-hub-active .a4p-hub-chip.is-body .a4p-hub-chip-label")).map((c) => c.textContent);
	const modeBtn = modal.querySelector(".a4p-hub-modebtn");
	const original = await H.read(GA);
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [] });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", titles: [], body: [], issue: null, scope: null });
		plugin.session.detail = true;
		if (ui.bodyMode) modeBtn.click();
		ui.inputEl.value = "";
		ui.reload();
		await sleep(500);
		const wordNotes = ui.sorted.length;

		// ── 「제목 / 본문」 단추 ──
		check("찾기 칸 옆에 「제목」 단추가 있다", modeBtn && modeBtn.textContent === "제목" && !modeBtn.classList.contains("is-body"));
		modeBtn.click();
		check("누르면 「본문」으로 바뀌고 찾기 칸의 안내도 바뀐다", ui.bodyMode === true && modeBtn.textContent === "본문" && modeBtn.classList.contains("is-body") && ui.inputEl.placeholder.includes("본문"), ui.inputEl.placeholder);

		// ── 본문 낱말 + Enter ──
		await type(WORD);
		check("본문을 찾는 동안에는 치는 글자로 제목을 좁히지 않는다", f().text === "" && ui.sorted.length === wordNotes, [f().text, ui.sorted.length]);
		const enter = key("Enter");
		await settled();
		check("낱말을 치고 Enter를 누르면 본문 낱말로 걸린다", enter.defaultPrevented && JSON.stringify(f().body) === JSON.stringify([WORD]) && f().titles.length === 0 && ui.inputEl.value === "", [f().body, f().titles]);
		check("「지금 조건」에 본문 칩이 생긴다", JSON.stringify(bodyChips()) === JSON.stringify([`본문 「${WORD}」`]), bodyChips());
		check("본문에 그 낱말이 든 노트만 남는다 — 값 없는 노트도 함께", same(paths(), [GA, NA, PLAIN]), paths());
		check("읽기가 끝나면 「찾는 중」 줄이 사라진다", getComputedStyle(modal.querySelector(".a4p-hub-bodybusy")).display === "none");

		// ── 목록의 「본문에서」 칸 ──
		const heads = Array.from(modal.querySelectorAll(".a4p-hub-colhead > span")).map((c) => c.textContent);
		check("칸 이름 줄에 「본문에서」가 선다", heads.includes("본문에서"), heads);
		const row = (p) => Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === p);
		await waitFor(() => row(GA)?.querySelector(".a4p-hub-c-why mark"), 4000);
		const cell = row(GA)?.querySelector(".a4p-hub-c-why");
		check("줄마다 낱말이 나오는 대목이 보이고 낱말에 형광펜이 칠해진다", cell && cell.querySelector("mark")?.textContent === WORD && cell.textContent.includes("책갈피에서 찾았다"), cell?.textContent);

		// ── 미리보기에서 칠하기 ──
		row(GA).querySelector(".a4p-hub-title").click();
		await waitFor(() => modal.querySelector(".a4p-hub-pv-body mark.a4p-hub-hit"), 5000);
		const marks = Array.from(modal.querySelectorAll(".a4p-hub-pv-body mark.a4p-hub-hit")).map((m) => m.textContent);
		check("미리보기 본문에서도 찾는 낱말이 칠해진다", marks.length === 1 && marks[0] === WORD, marks);
		ui.preview.close();
		await sleep(200);

		// ── 둘째 낱말: 좁히기 · 구절 ──
		await type(WORD2);
		key("Enter");
		await settled();
		check("또 치고 Enter를 누르면 두 낱말이 모두 본문에 든 노트로", JSON.stringify(f().body) === JSON.stringify([WORD, WORD2]) && same(paths(), [NA]), [f().body, paths()]);
		ui.inputEl.focus();
		key("Backspace");
		await settled();
		check("빈 칸에서 ⌫ 를 누르면 마지막 본문 낱말이 빠진다", JSON.stringify(f().body) === JSON.stringify([WORD]) && same(paths(), [GA, NA, PLAIN]), [f().body, paths().length]);
		await type(`오래된 ${WORD2}`);
		key("Enter");
		await settled();
		check("띄어 쓴 구절은 한 덩어리로 찾는다 — 줄이 갈린 구절도", JSON.stringify(f().body) === JSON.stringify([WORD, `오래된 ${WORD2}`]) && same(paths(), [NA]), [f().body, paths()]);
		modal.querySelectorAll(".a4p-hub-active .a4p-hub-chip.is-body .a4p-hub-chip-x")[1].click();
		await settled();
		check("칩의 × 로도 빠진다", JSON.stringify(f().body) === JSON.stringify([WORD]));

		// ── 값 조건과 함께 ──
		ui.mutate((x) => (x.tags = ["없는태그-본문확인"]));
		await settled();
		check("다른 조건과 함께 걸린다(태그가 없으면 0)", ui.sorted.length === 0);

		// ── 결과가 0일 때 — 나올 길 ──
		const ways = Array.from(modal.querySelectorAll(".a4p-hub-list .a4p-hub-empty-way"));
		const way = ways.find((w) => w.textContent.includes("#없는태그-본문확인"));
		check("결과가 0이면 「조건 하나를 빼면 N개」가 뜬다", way && way.textContent.includes("3개") && ways.length === 1, ways.map((w) => w.textContent));
		check("「한 걸음 뒤로」와 「조건 지우기」도 있다", ["← 한 걸음 뒤로", "조건 지우기"].every((t) => Array.from(modal.querySelectorAll(".a4p-hub-empty-acts button")).some((b) => b.textContent === t)));
		way?.click();
		await settled();
		check("그 칩을 누르면 그 조건만 빠지고 노트가 나온다", f().tags.length === 0 && JSON.stringify(f().body) === JSON.stringify([WORD]) && same(paths(), [GA, NA, PLAIN]), [f().tags, paths().length]);

		// ── 노트의 글이 바뀌면 따라간다 ──
		await app.vault.modify(H.file(GA), original.replace(WORD, "다른낱말"));
		await waitFor(() => same(paths(), [NA, PLAIN]) && !ui.bodyRun, 8000);
		check("노트에서 낱말을 지우면 결과에서 빠진다(그 노트만 다시 읽는다)", same(paths(), [NA, PLAIN]), paths());
		await app.vault.modify(H.file(GA), original);
		await waitFor(() => same(paths(), [GA, NA, PLAIN]) && !ui.bodyRun, 8000);
		check("다시 적으면 돌아온다", same(paths(), [GA, NA, PLAIN]), paths());

		// ── 제목 방식에서: ⇧Enter · b:낱말 ──
		ui.mutate((x) => (x.body = []));
		await settled();
		modeBtn.click();
		check("단추를 다시 누르면 「제목」으로 돌아온다", ui.bodyMode === false && modeBtn.textContent === "제목");
		await type(WORD);
		check("제목 방식에서는 치는 동안 제목으로 좁혀진다(제목에 없는 낱말이면 0)", f().text === WORD && ui.sorted.length === 0, [f().text, ui.sorted.length]);
		const toBody = Array.from(modal.querySelectorAll(".a4p-hub-empty-acts button")).find((b) => b.textContent === "본문에서 찾아보기");
		check("제목에 없으면 「본문에서 찾아보기」 단추가 뜬다", !!toBody);
		toBody?.click();
		await settled();
		check("누르면 그 낱말을 본문에서 찾는다", JSON.stringify(f().body) === JSON.stringify([WORD]) && f().text === "" && f().titles.length === 0 && ui.inputEl.value === "" && same(paths(), [GA, NA, PLAIN]), [f().body, paths().length]);
		ui.mutate((x) => (x.body = []));
		await settled();
		await type(WORD);
		const shift = key("Enter", { shiftKey: true });
		await settled();
		check("제목 방식에서도 ⇧Enter는 본문에서 찾는다", shift.defaultPrevented && JSON.stringify(f().body) === JSON.stringify([WORD]) && f().titles.length === 0 && same(paths(), [GA, NA, PLAIN]), [f().body, f().titles]);
		ui.mutate((x) => (x.body = []));
		await settled();
		await type(`b:${WORD} 시험`);
		key("Enter");
		await settled();
		check("b:낱말 은 본문 낱말로, 나머지는 제목 낱말로 걸린다", JSON.stringify(f().body) === JSON.stringify([WORD]) && JSON.stringify(f().titles) === JSON.stringify(["시험"]) && same(paths(), [GA, NA, PLAIN]), [f().body, f().titles, paths().length]);

		// ── 이미 읽은 낱말은 다시 읽지 않는다 ──
		const known = plugin.body.ready([WORD], plugin.store.index.list().map((r) => r.path));
		check("한 번 읽은 낱말은 기억해 둔다", known === true);
	} finally {
		if ((await H.read(GA)) !== original) await app.vault.modify(H.file(GA), original);
		if (ui.bodyMode) modeBtn.click();
		ui.preview.close?.();
		ui.inputEl.value = "";
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.settings.recentFilters = JSON.parse(saved.recent);
		plugin.history.back = saved.back;
		plugin.history.fwd = saved.fwd;
		ui.reload();
		await sleep(300);
	}
	return H.done();
})()
