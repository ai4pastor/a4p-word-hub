// 노트를 휴지통으로 — 확인 창(줄마다 남기기) · 닫기는 안 옮김 · 값 노트 거부 · 링크 수 · 실제 옮기기 · 되살리기 · 하나는 바로
// ※ 옮긴 노트는 모두 되살리고 끝난다(휴지통에는 사본이 남는다). 중간에 멈췄으면 scripts/seed-test-notes.mjs로 다시 심는다.
(async () => {
	const { plugin, check, note, waitFor, sleep } = H;
	const names = ["휴지통 가", "휴지통 나", "휴지통 다", "휴지통 남는 노트"];
	if (!(await H.ready(names))) return H.done();
	const paths = names.slice(0, 3).map(note);
	const stay = note("휴지통 남는 노트");
	const actions = plugin.actions;
	const savedQuick = plugin.settings.quickTrash;
	const before = {};
	for (const p of paths) before[p] = { text: await H.read(p), mtime: H.file(p).stat.mtime };
	const backAll = async () => {
		for (let i = 0; i < 6 && actions.restorable > 0; i++) await actions.restoreTrashed();
		await waitFor(() => paths.every((p) => H.file(p) && plugin.store.index.get(p)), 8000);
	};
	try {
		actions.trashLog.clear();
		await waitFor(() => app.metadataCache.resolvedLinks[stay] && Object.keys(app.metadataCache.resolvedLinks[stay]).length >= 2, 8000);

		const valueNote = plugin.store.taxonomy.entries.R[0]?.path;
		if (valueNote) {
			actions.trashNotes([valueNote]);
			await sleep(300);
			check("값 노트는 옮기지 않는다", !document.querySelector(".modal.a4p-hub-trash") && !!H.file(valueNote));
		}

		// ── 여러 노트: 먼저 보여 준다 ──
		let gone = null;
		actions.trashNotes(paths, (g) => (gone = g));
		const modal = await waitFor(() => document.querySelector(".modal.a4p-hub-trash"));
		if (!check("여러 노트면 확인 창이 뜬다", modal)) return H.done();
		const head = () => Array.from(modal.querySelectorAll(".a4p-hub-bulk-head > *")).map((e) => e.textContent);
		check("노트 수 · 옮기는 곳 · 영구 삭제 아님 · 되살리기를 알린다", head()[0].includes("3개") && head().some((t) => t.includes("옮기는 곳")) && head().some((t) => t.includes("영구 삭제는 아닙니다") && t.includes("되살리기")), head());
		const rows = Array.from(modal.querySelectorAll(".a4p-hub-trash-row"));
		const texts = rows.map((r) => r.innerText);
		check("링크 수는 남는 노트에서 오는 것만 센다", texts[0].includes("링크하는 노트 1개") && !texts[1].includes("링크하는 노트") && texts[2].includes("링크하는 노트 1개"), texts);
		check("줄마다 네모가 있고 처음에는 모두 골라져 있다", rows.length === 3 && rows.every((r) => r.querySelector(".a4p-hub-cb") && r.classList.contains("is-checked")));
		await sleep(100);
		check("포커스는 「닫기」에", (document.activeElement?.textContent ?? "").startsWith("닫기"));
		const go = modal.querySelector(".a4p-hub-bulk-foot .mod-warning");
		rows[1].click();
		await sleep(60);
		check("줄을 누르면 그 노트는 남긴다(수가 줄어든다)", !rows[1].classList.contains("is-checked") && go.textContent.includes("2개") && head()[0].includes("2개") && head()[0].includes("1개는 남깁니다"), [go.textContent, head()[0]]);
		const tools = Array.from(modal.querySelectorAll(".a4p-hub-trash-tools .a4p-hub-clear"));
		const keepLinked = tools.find((t) => t.textContent.includes("링크된"));
		if (check("「링크된 N개는 남기기」가 있다", keepLinked, tools.map((t) => t.textContent))) {
			keepLinked.click();
			await sleep(60);
			check("링크된 노트를 모두 남기면 옮길 것이 없다 — 단추가 꺼진다", go.disabled && go.textContent.includes("0개"), go.textContent);
		}
		tools.find((t) => t.textContent.includes("모두 다시 고르기"))?.click();
		await sleep(60);
		check("「모두 다시 고르기」로 되돌린다", rows.every((r) => r.classList.contains("is-checked")) && go.textContent.includes("3개") && !go.disabled, go.textContent);
		modal.querySelector(".a4p-hub-bulk-foot button").click();
		await sleep(300);
		check("닫으면 아무것도 옮기지 않는다", paths.every((p) => H.file(p)) && gone === null && actions.restorable === 0);

		// ── 하나를 남기고 둘만 옮긴다 ──
		actions.trashNotes(paths, (g) => (gone = g));
		const modal2 = await waitFor(() => document.querySelector(".modal.a4p-hub-trash"));
		modal2.querySelectorAll(".a4p-hub-trash-row")[1].click();
		await sleep(60);
		modal2.querySelector(".a4p-hub-bulk-foot .mod-warning").click();
		await waitFor(() => gone !== null, 15000);
		await sleep(800);
		check("고른 둘만 볼트에서 사라진다", gone && gone.length === 2 && !H.file(paths[0]) && !!H.file(paths[1]) && !H.file(paths[2]), gone);
		check("색인에서도 빠진다", !plugin.store.index.get(paths[0]) && !plugin.store.index.get(paths[2]) && !!plugin.store.index.get(paths[1]));
		check("남는 노트는 그대로", !!H.file(stay));
		check("되살릴 수 있는 노트 2개로 적힌다", actions.restorable === 2, actions.restorable);
		const notice = Array.from(document.querySelectorAll(".notice")).find((n) => n.querySelector(".a4p-hub-notice-btn"));
		check("알림에 「되살리기」 단추가 있다", notice && notice.textContent.includes("휴지통으로 옮겼습니다"), notice?.textContent);

		// ── 되살리기 ──
		const back = await actions.restoreTrashed();
		await waitFor(() => H.file(paths[0]) && H.file(paths[2]) && plugin.store.index.get(paths[0]) && plugin.store.index.get(paths[2]), 8000);
		check("둘 다 제자리에 돌아온다", back.length === 2 && !!H.file(paths[0]) && !!H.file(paths[2]), back);
		check("글이 옮기기 전과 글자까지 같다", (await H.read(paths[0])) === before[paths[0]].text && (await H.read(paths[2])) === before[paths[2]].text);
		// 새 파일에 반응하는 다른 플러그인(Templater 등)이 0.3초쯤 뒤 다시 써서 날짜가 바뀔 수 있다 — 허브가 맞춰 놓을 때까지 기다린다
		await actions.settling;
		await sleep(300);
		check("고친 날짜도 그대로(다른 플러그인이 다시 쓴 뒤에도)", H.file(paths[0])?.stat.mtime === before[paths[0]].mtime && H.file(paths[2])?.stat.mtime === before[paths[2]].mtime, [H.file(paths[0])?.stat.mtime, before[paths[0]].mtime]);
		check("날짜를 맞춘 뒤에도 글은 그대로", (await H.read(paths[0])) === before[paths[0]].text && (await H.read(paths[2])) === before[paths[2]].text);
		check("색인에 다시 잡히고 값도 그대로", (plugin.store.index.get(paths[0])?.values.W ?? []).length === 1);
		check("되살린 뒤에는 기억을 비운다", actions.restorable === 0);
		await waitFor(() => Object.keys(app.metadataCache.resolvedLinks[stay] ?? {}).length >= 2, 8000);
		check("남는 노트의 링크가 다시 이어진다", Object.keys(app.metadataCache.resolvedLinks[stay] ?? {}).includes(paths[0]));

		// ── 노트 하나: 설정이 켜져 있으면 묻지 않고 바로 ──
		plugin.settings.quickTrash = true;
		gone = null;
		actions.trashNotes([paths[1]], (g) => (gone = g));
		await waitFor(() => gone !== null, 8000);
		check("하나는 창 없이 바로 옮긴다", !document.querySelector(".modal.a4p-hub-trash") && gone && gone.length === 1 && !H.file(paths[1]), gone);
		// 그 자리에 그새 같은 이름의 노트가 생겼으면 덮어쓰지 않는다
		await app.vault.create(paths[1], "그새 새로 만든 노트\n");
		const none = await actions.restoreTrashed();
		check("그 자리에 노트가 있으면 덮어쓰지 않고 건너뛴다", none.length === 0 && (await H.read(paths[1])) === "그새 새로 만든 노트\n", none);
		await app.vault.adapter.write(paths[1], before[paths[1]].text);
		await sleep(600);

		// ── 설정을 끄면 하나도 먼저 보여 준다 ──
		plugin.settings.quickTrash = false;
		gone = null;
		actions.trashNotes([paths[1]], (g) => (gone = g));
		const modal3 = await waitFor(() => document.querySelector(".modal.a4p-hub-trash"), 3000);
		check("설정을 끄면 하나도 확인 창을 띄운다", modal3 && modal3.querySelectorAll(".a4p-hub-trash-row").length === 1 && modal3.querySelector(".a4p-hub-trash-tools")?.style.display === "none");
		modal3?.querySelector(".a4p-hub-bulk-foot button").click();
		await sleep(300);
		check("닫으면 그대로", !!H.file(paths[1]) && gone === null);
	} finally {
		plugin.settings.quickTrash = savedQuick;
		await H.closeModals();
		await backAll();
		document.querySelectorAll(".notice").forEach((n) => n.querySelector(".a4p-hub-notice-btn") && n.remove());
	}
	check("끝난 뒤 시험 노트가 모두 제자리에 있다", paths.every((p) => H.file(p)) && !!H.file(stay));
	return H.done();
})()
