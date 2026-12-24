// 이어진 노트 — 미리보기에 「이 노트를 링크한 노트 · 값이 겹치는 노트」가 한 줄로 접혀 있고, 펼쳐서 누르면 이어서 미리보기
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	const NAMES = ["이어짐 가", "이어짐 나", "이어짐 다"];
	if (!(await H.ready(NAMES))) return H.done();
	const [GA, NA, DA] = NAMES.map(H.note);
	// 링크 지도가 따라올 때까지(방금 심은 노트일 수 있다)
	await waitFor(() => app.metadataCache.resolvedLinks[NA]?.[GA] && app.metadataCache.resolvedLinks[DA]?.[GA], 8000);
	const saved = { filter: JSON.stringify(plugin.session.filter), expanded: Array.from(plugin.session.expanded), back: plugin.history.back.slice(), fwd: plugin.history.fwd.slice(), recent: JSON.stringify(plugin.settings.recentFilters) };
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const f = () => plugin.session.filter;
	const rel = () => modal.querySelector(".a4p-hub-pv-props .a4p-hub-rel");
	const rows = (i) => Array.from(rel()?.querySelectorAll(".a4p-hub-rel-sec")[i]?.querySelectorAll(".a4p-hub-rel-row") ?? []);
	const title = (r) => r.querySelector(".a4p-hub-rel-title")?.textContent;
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [] });
		Object.assign(f(), { tags: ["이어짐확인용"], folders: [], years: [], text: "", titles: [], body: [], issue: null, scope: null });
		plugin.session.expanded.delete("pv-rel");
		ui.inputEl.value = "";
		ui.reload();
		await sleep(500);
		const row = Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === GA);
		if (!check("시험 노트가 목록에 있다", row, ui.sorted.length)) return H.done();
		row.querySelector(".a4p-hub-title").click();
		await waitFor(() => rel(), 5000);

		// ── 접힌 한 줄 ──
		check("미리보기 속성 칸 아래에 「이어진 노트」 줄이 있다", rel() && rel().querySelector(".a4p-hub-rel-name")?.textContent === "이어진 노트" && !rel().classList.contains("is-open"));
		const n = rel()?.querySelector(".a4p-hub-rel-n")?.textContent ?? "";
		check("링크한 노트 수와 값이 겹치는 노트 수가 적혀 있다", n.includes("링크한 노트 2") && /값이 겹치는 노트 \d+/.test(n), n);
		check("접혀 있을 때는 줄을 그리지 않는다", rel().querySelectorAll(".a4p-hub-rel-row").length === 0);

		// ── 펼치기 ──
		rel().querySelector(".a4p-hub-rel-head").click();
		await waitFor(() => rel()?.classList.contains("is-open"), 3000);
		check("누르면 펼쳐지고 그것을 기억한다", rel().classList.contains("is-open") && plugin.session.expanded.has("pv-rel"));
		const back = rows(0).map(title).sort();
		check("이 노트를 링크한 노트가 보인다", JSON.stringify(back) === JSON.stringify(["이어짐 나", "이어짐 다"]), back);
		const sim = rows(1);
		check("값이 겹치는 노트 — 주제와 태그가 함께 겹치는 노트가 맨 위", sim.length > 0 && title(sim[0]) === "이어짐 나", sim.slice(0, 3).map(title));
		const why = sim[0]?.querySelector(".a4p-hub-rel-why")?.textContent ?? "";
		check("겹친 값이 무엇인지 적혀 있다", why.includes("십자가") && why.includes("#이어짐확인용"), why);
		check("링크만 하고 값이 안 겹치는 노트는 「값이 겹치는 노트」에 없다(주제 · 태그가 겹쳐야 한다)", !sim.some((r) => title(r) === "이어짐 다"));

		// ── 줄을 누르면 이어서 미리보기 · ← 로 돌아온다 ──
		sim[0].click();
		await waitFor(() => ui.preview.file?.path === NA, 4000);
		check("줄을 누르면 그 노트를 이어서 미리보기한다(목록에서 고른 줄은 그대로)", ui.preview.file?.path === NA && ui.preview.rowKey === GA);
		check("이어서 들어간 노트의 머리줄에는 ▲ ▼ 가 없다(←가 먼저다)", modal.querySelectorAll(".a4p-hub-pv-stepbtn").length === 0);
		ui.handleEscape();
		await waitFor(() => ui.preview.file?.path === GA, 4000);
		check("Esc 한 번에 그 전 노트로 돌아온다", ui.preview.file?.path === GA && ui.preview.isOpen);

		// ── 목록으로 보기 ──
		await waitFor(() => rel()?.querySelector(".a4p-hub-rel-sh .a4p-hub-clear"), 3000);
		rel().querySelector(".a4p-hub-rel-sh .a4p-hub-clear").click();
		await sleep(600);
		const paths = ui.sorted.map((r) => r.path).sort();
		check("「목록으로 보기」를 누르면 링크한 노트들만 목록에 모인다", f().scope && JSON.stringify(paths) === JSON.stringify([NA, DA].sort()), [f().scope?.label, paths]);
		check("조건 줄에 묶음 칩이 붙는다", Array.from(modal.querySelectorAll(".a4p-hub-chip.is-scope")).some((c) => c.textContent.includes("이어짐 가")));
	} finally {
		ui.preview.close?.();
		ui.inputEl.value = "";
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.expanded = new Set(saved.expanded);
		plugin.settings.recentFilters = JSON.parse(saved.recent);
		plugin.history.back = saved.back;
		plugin.history.fwd = saved.fwd;
		ui.reload();
		await sleep(300);
	}
	return H.done();
})()
