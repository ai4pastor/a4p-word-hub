// 고른 노트를 휴지통으로 — 확인 창 · 닫기는 안 옮김 · 값 노트 거부 · 링크 수 · 실제 옮기기
// ※ 시험 노트 셋이 휴지통으로 간다 — 돌린 뒤에는 scripts/seed-test-notes.mjs로 다시 심는다.
(async () => {
	const { plugin, check, note, waitFor, sleep } = H;
	const names = ["휴지통 가", "휴지통 나", "휴지통 다", "휴지통 남는 노트"];
	if (!(await H.ready(names))) return H.done();
	const paths = names.slice(0, 3).map(note);
	const stay = note("휴지통 남는 노트");
	await waitFor(() => app.metadataCache.resolvedLinks[stay] && Object.keys(app.metadataCache.resolvedLinks[stay]).length >= 2, 8000);

	const valueNote = plugin.store.taxonomy.entries.R[0]?.path;
	if (valueNote) {
		plugin.actions.trashNotes([valueNote]);
		await sleep(300);
		check("값 노트는 옮기지 않는다", !document.querySelector(".modal.a4p-hub-trash"));
	}

	let gone = null;
	plugin.actions.trashNotes(paths, (g) => (gone = g));
	const modal = await waitFor(() => document.querySelector(".modal.a4p-hub-trash"));
	if (!check("확인 창이 뜬다", modal)) return H.done();
	const head = Array.from(modal.querySelectorAll(".a4p-hub-bulk-head > *")).map((e) => e.textContent);
	check("노트 수 · 옮기는 곳 · 영구 삭제 아님을 알린다", head[0].includes("3개") && head.some((t) => t.includes("옮기는 곳")) && head.some((t) => t.includes("영구 삭제는 아닙니다")), head);
	const rows = Array.from(modal.querySelectorAll(".a4p-hub-trash-row")).map((r) => r.innerText);
	check("링크 수는 남는 노트에서 오는 것만 센다", rows[0].includes("링크하는 노트 1개") && !rows[1].includes("링크하는 노트") && rows[2].includes("링크하는 노트 1개"), rows);
	await sleep(100);
	check("포커스는 「닫기」에", (document.activeElement?.textContent ?? "").startsWith("닫기"));
	modal.querySelector(".a4p-hub-bulk-foot button").click();
	await sleep(300);
	check("닫으면 아무것도 옮기지 않는다", paths.every((p) => H.file(p)) && gone === null);

	plugin.actions.trashNotes(paths, (g) => (gone = g));
	const modal2 = await waitFor(() => document.querySelector(".modal.a4p-hub-trash"));
	modal2.querySelector(".a4p-hub-bulk-foot .mod-warning").click();
	await waitFor(() => gone !== null, 15000);
	await sleep(800);
	check("셋 다 볼트에서 사라진다", gone && gone.length === 3 && paths.every((p) => !H.file(p)), gone);
	check("색인에서도 빠진다", paths.every((p) => !plugin.store.index.get(p)));
	check("남는 노트는 그대로", !!H.file(stay));
	await H.closeModals();
	return H.done({ note: "시험 노트를 다시 심으려면: node scripts/seed-test-notes.mjs" });
})()
