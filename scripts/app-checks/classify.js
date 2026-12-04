// 템플릿으로 분류 — 시험용 템플릿(AI 없음)으로 확인 → 제안 받기 → 제안 보기 → 적용 → 되돌리기
(async () => {
	const { plugin, check, note, read, waitFor, sleep } = H;
	const names = ["분류 A 값 없음", "분류 B 값 있음", "분류 C 짧음"];
	if (!(await H.ready(names))) return H.done();
	const tpl = H.mockTemplate();
	if (!check("시험용 분류 템플릿이 있다", tpl)) return H.done();
	const paths = names.map(note);
	const saved = plugin.settings.classifyTemplate;
	plugin.settings.classifyTemplate = tpl;
	try {
		check("실행할 수 있는 상태(Templater 켜짐)", plugin.runner.status().ok, plugin.runner.status().reason);
		const original = await Promise.all(paths.map(read));
		const holder = app.fileManager;
		const hadOwn = Object.prototype.hasOwnProperty.call(holder, "processFrontMatter");
		const fnBefore = holder.processFrontMatter;

		plugin.actions.classify(paths);
		const modal = await waitFor(() => document.querySelector(".modal.a4p-hub-classify"));
		if (!check("확인 창이 뜬다", modal)) return H.done();
		check("확인 창에 노트 수가 나온다", modal.querySelector(".a4p-hub-bulk-foot .mod-cta").textContent.includes("3개"));
		modal.querySelector(".a4p-hub-bulk-foot .mod-cta").click();
		await sleep(150);
		check("제안을 받는 동안 속성 쓰기를 가로챈다", holder.processFrontMatter !== fnBefore);
		const review = await waitFor(() => modal.querySelector(".a4p-hub-cl-opts"), 40000);
		if (!check("제안 화면이 뜬다", review)) return H.done();
		check("끝나면 가로채기를 걷는다", holder.processFrontMatter === fnBefore && Object.prototype.hasOwnProperty.call(holder, "processFrontMatter") === hadOwn);
		const afterRun = await Promise.all(paths.map(read));
		check("제안을 받는 동안 노트는 그대로", afterRun.every((t, i) => t === original[i]));
		check("템플릿 알림은 화면에 남지 않는다", document.querySelectorAll(".notice-container .notice:not([style*='display: none'])").length === 0);

		const rows = () =>
			Array.from(modal.querySelectorAll(".a4p-hub-cl-row")).map((row) => ({
				changes: Array.from(row.querySelectorAll(".a4p-hub-bulk-change")).map((c) => Array.from(c.children).map((x) => x.textContent).join(" ")),
				msgs: Array.from(row.querySelectorAll(".a4p-hub-cl-msg")).map((m) => m.textContent),
			}));
		let r = rows();
		check("값 없는 노트: 네 축과 태그 제안", r[0].changes.length === 5, r[0].changes);
		check("목록 밖 값은 뺀다", r[0].msgs.some((m) => m.includes("없는시험값")), r[0].msgs);
		check("값 있는 노트: Route는 그대로", !r[1].changes.some((c) => c.startsWith("route")) && r[1].msgs.some((m) => m.includes("그대로 둠")), r[1]);
		check("짧은 노트: 제안 없음 + 템플릿 알림", r[2].changes.length === 0 && r[2].msgs.some((m) => m.includes("내용이 부족")), r[2].msgs);

		const mode = modal.querySelector(".a4p-hub-cl-mode");
		mode.value = "append";
		mode.dispatchEvent(new Event("change"));
		await sleep(150);
		r = rows();
		check("덧붙이기: 있는 값은 남는다", r[1].changes.some((c) => c.startsWith("doctrine") && c.includes("은혜") && c.includes("부활")), r[1].changes);
		const mode2 = modal.querySelector(".a4p-hub-cl-mode");
		mode2.value = "replace";
		mode2.dispatchEvent(new Event("change"));
		await sleep(150);

		modal.querySelector(".a4p-hub-bulk-foot .mod-cta").click();
		await waitFor(() => !document.querySelector(".modal.a4p-hub-classify") && !plugin.writer.isBusy);
		await sleep(1200);
		const applied = await Promise.all(paths.map(read));
		check("적용: 값 없는 노트에 속성이 생기고 본문은 그대로", applied[0].startsWith("---\n") && applied[0].endsWith(original[0]), applied[0].slice(0, 60));
		check("적용: 글 한 줄 world는 글 한 줄로", applied[1].includes('world: "[[📩 201 청소년부 설교]]"') && applied[1].includes('route: "[[📝완료]]"'));
		check("적용: 제안 없는 노트는 그대로", applied[2] === original[2]);
		const last = await plugin.writer.last();
		check("되돌리기 기록에 남는다", last && last.label.startsWith("템플릿 분류") && last.items.length === 2, last?.label);
		await H.undo();
		const undone = await Promise.all(paths.map(read));
		check("되돌리면 원문과 글자까지 같다", undone.every((t, i) => t === original[i]));
	} finally {
		plugin.settings.classifyTemplate = saved;
		await H.closeModals();
	}
	return H.done();
})()
