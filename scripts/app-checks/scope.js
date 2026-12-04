// 탐색기에서 바로 허브로 — 우클릭 차림표 · 묶음 조건(값 없는 노트도 보임) · 칩으로 풀기
(async () => {
	const { plugin, check, note, waitFor, sleep } = H;
	if (!(await H.ready(["분류 A 값 없음", "분류 B 값 있음", "휴지통 남는 노트"]))) return H.done();
	const folder = H.file(H.DIR);
	const prev = JSON.parse(JSON.stringify(plugin.session.filter));
	const prevView = plugin.session.view;

	// 차림표에 무엇이 붙는지 — 다른 플러그인의 처리기도 불리므로 무엇을 불러도 받아 주는 가짜 차림표를 쓴다
	const titlesFor = (event, arg) => {
		const titles = [];
		const item = new Proxy({}, { get: (_, k) => (k === "setTitle" ? (t) => (titles.push(String(t)), item) : () => item) });
		const menu = new Proxy({}, { get: (_, k) => (k === "addItem" ? (cb) => (cb(item), menu) : () => menu) });
		app.workspace.trigger(event, menu, arg, "a4p-hub-check");
		return titles.filter((t) => t.includes("WORD 허브"));
	};
	const tplSaved = plugin.settings.classifyTemplate;
	plugin.settings.classifyTemplate = H.mockTemplate() ?? tplSaved;
	try {
		const onFolder = titlesFor("file-menu", folder);
		check("폴더 우클릭: 허브에서 보기 · 템플릿으로 분류", onFolder.includes("WORD 허브에서 보기") && onFolder.some((t) => t.includes("템플릿으로 분류")), onFolder);
		const onFile = titlesFor("file-menu", H.file(note("분류 A 값 없음")));
		check("노트 하나 우클릭: 분류만", !onFile.includes("WORD 허브에서 보기") && onFile.some((t) => t.includes("이 노트를 템플릿으로 분류")), onFile);
		const onFiles = titlesFor("files-menu", [H.file(note("분류 A 값 없음")), H.file(note("분류 B 값 있음"))]);
		check("여러 노트 우클릭: 둘 다", onFiles.length === 2, onFiles);
		plugin.settings.classifyTemplate = "";
		check("분류 템플릿이 없으면 분류 항목은 없다", titlesFor("file-menu", folder).join() === "WORD 허브에서 보기");
	} finally {
		plugin.settings.classifyTemplate = tplSaved;
	}

	try {
		plugin.openScope([folder], []);
		await waitFor(() => document.querySelector(".a4p-hub-modal .a4p-hub-chip.is-scope"), 8000);
		const chip = document.querySelector(".a4p-hub-modal .a4p-hub-chip.is-scope");
		if (!check("허브가 묶음 칩과 함께 열린다", chip && chip.textContent.includes("확인용"), chip?.textContent)) return H.done();
		await sleep(300);
		const shown = () => Array.from(document.querySelectorAll(".a4p-hub-modal .a4p-hub-row")).map((r) => r.dataset.path);
		const inFolder = plugin.store.index.list().filter((r) => r.path.startsWith(H.DIR + "/")).length;
		check("그 폴더의 노트만 보인다", shown().length === inFolder && shown().every((p) => p.startsWith(H.DIR + "/")), { shown: shown().length, inFolder });
		check("값 없는 노트도 보인다", shown().includes(note("분류 A 값 없음")));

		plugin.openScope([], [H.file(note("분류 B 값 있음")), H.file(note("휴지통 남는 노트"))]);
		await sleep(600);
		check("고른 노트 둘만 보인다", shown().length === 2 && document.querySelector(".a4p-hub-modal .a4p-hub-chip.is-scope").textContent.includes("고른 노트 2개"), shown());
		document.querySelector(".a4p-hub-modal .a4p-hub-chip.is-scope .a4p-hub-chip-x").click();
		await sleep(500);
		check("칩의 ×로 묶음을 푼다", plugin.session.filter.scope === null && !document.querySelector(".a4p-hub-modal .a4p-hub-chip.is-scope"));
	} finally {
		H.closeHub();
		plugin.applyFilter(prev);
		plugin.session.view = prevView;
	}
	return H.done();
})()
