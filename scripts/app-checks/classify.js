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
		await sleep(80);
		check("여러 노트면 첫 포커스는 실행 단추가 아니라 개수 칸", document.activeElement === modal.querySelector(".a4p-hub-cl-limit input"), document.activeElement?.className);
		check("확인 창이 「믿을 수 있는 템플릿만」을 알린다", modal.querySelector(".a4p-hub-cl-notes").textContent.includes("믿을 수 있는 템플릿만"));
		modal.querySelector(".a4p-hub-bulk-foot .mod-cta").click();
		await sleep(150);
		check("제안을 받는 동안 속성 쓰기를 가로챈다", holder.processFrontMatter !== fnBefore);
		const review = await waitFor(() => modal.querySelector(".a4p-hub-cl-opts"), 40000);
		if (!check("제안 화면이 뜬다", review)) return H.done();
		check("끝나면 가로채기를 걷는다", holder.processFrontMatter === fnBefore && Object.prototype.hasOwnProperty.call(holder, "processFrontMatter") === hadOwn);
		const afterRun = await Promise.all(paths.map(read));
		check("제안을 받는 동안 노트는 그대로", afterRun.every((t, i) => t === original[i]));
		// 창이 가려져 있으면 앞서 뜬 허브 알림이 화면에 남아 있기도 하다 — 템플릿이 띄운 알림만 본다
		const shown = Array.from(document.querySelectorAll(".notice-container .notice"))
			.filter((n) => n.style.display !== "none")
			.map((n) => n.textContent)
			.filter((t) => t.includes("(시험)") || t.includes("내용이 부족"));
		check("템플릿 알림은 화면에 남지 않는다", shown.length === 0, shown);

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

		// 태그는 「바꾸기」여도 기본으로 덧붙인다 — 사람이 붙인 태그가 빠지지 않게
		r = rows();
		const tagLine = (row) => row.changes.find((c) => c.startsWith("tags")) ?? "";
		check("태그: 기본은 있는 태그를 두고 덧붙인다", tagLine(r[1]).split("→")[1]?.includes("옛태그") && tagLine(r[1]).split("→")[1]?.includes("시험태그"), tagLine(r[1]));
		const tagCheck = () => Array.from(modal.querySelectorAll(".a4p-hub-cl-opt")).find((l) => l.textContent.includes("태그도 바꾸기"))?.querySelector("input");
		tagCheck().click();
		await sleep(150);
		r = rows();
		check("태그: 「태그도 바꾸기」를 켜면 통째로 바꾼다", !tagLine(r[1]).split("→")[1]?.includes("옛태그") && tagLine(r[1]).split("→")[1]?.includes("시험태그"), tagLine(r[1]));
		tagCheck().click();
		await sleep(150);

		// 노트 표시를 꺼도 목록을 다시 그리지 않는다(보던 자리가 튀지 않게) · 아래 단추의 수만 바뀐다
		const firstRow = modal.querySelector(".a4p-hub-cl-row");
		const cta = () => modal.querySelector(".a4p-hub-bulk-foot .mod-cta");
		const box = firstRow.querySelector("input[type=checkbox]");
		box.click();
		await sleep(100);
		check("노트 표시를 끄면 그 줄만 바뀐다(목록은 그대로)", modal.querySelector(".a4p-hub-cl-row") === firstRow && firstRow.classList.contains("is-off") && cta().textContent.includes("1개"), cta().textContent);
		box.click();
		await sleep(100);
		check("다시 켜면 적용할 노트 수가 돌아온다", cta().textContent.includes("2개"), cta().textContent);

		// 받은 제안을 보는 중에 닫으려 하면(Esc · 창 밖 누르기) 한 번 묻는다
		plugin.classifying.close();
		await sleep(150);
		const ask = modal.querySelector(".a4p-hub-cl-ask");
		check("닫으려 하면 먼저 묻는다(창은 그대로)", document.querySelector(".modal.a4p-hub-classify") && ask && ask.textContent.includes("쓰지 않고 닫을까요"), ask?.textContent);
		check("묻는 동안 포커스는 「계속 보기」", document.activeElement?.textContent === "계속 보기", document.activeElement?.textContent);
		Array.from(modal.querySelectorAll(".a4p-hub-bulk-foot button")).find((b) => b.textContent === "계속 보기").click();
		await sleep(100);
		check("「계속 보기」를 누르면 제안이 그대로 남는다", !modal.querySelector(".a4p-hub-cl-ask") && rows().length === 3 && cta().textContent.includes("2개"));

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
