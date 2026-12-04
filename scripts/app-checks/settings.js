// 설정 화면 — 분류 템플릿 칸의 검증 · 없는 경로는 저장하지 않음 · 자동완성
(async () => {
	const { plugin, check, sleep, waitFor } = H;
	const tpl = H.mockTemplate();
	if (!check("시험용 분류 템플릿이 있다", tpl)) return H.done();
	const saved = plugin.settings.classifyTemplate;
	plugin.settings.classifyTemplate = tpl;
	try {
		app.setting.open();
		app.setting.openTabById("a4p-word-hub");
		const root = await waitFor(() => {
			const c = app.setting.activeTab?.containerEl;
			return c && c.classList.contains("a4p-hub-settings") && c.querySelector(".setting-item") ? c : null;
		}, 6000);
		if (!check("설정 화면이 열린다", root)) return H.done();
		const heads = Array.from(root.querySelectorAll(".setting-item-heading .setting-item-name")).map((e) => e.textContent);
		check("구역: PKM 폴더 · 빼고 볼 폴더 · 값 관리 · 분류 템플릿 · 속성 이름", ["PKM 폴더", "빼고 볼 폴더", "값 관리", "분류 템플릿", "속성 이름"].every((h) => heads.includes(h)), heads);
		const item = Array.from(root.querySelectorAll(".setting-item")).find((e) => e.querySelector(".setting-item-name")?.textContent === "분류 템플릿 노트");
		const input = item.querySelector("input");
		const status = item.nextElementSibling;
		await waitFor(() => status.innerText.includes("✓"), 3000);
		check("검증: 템플릿 있음 · Templater 켜짐", status.innerText.includes("✓") && status.innerText.includes("Templater 켜짐"), status.innerText);
		input.value = "없는 폴더/없는 템플릿.md";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
		check("없는 경로는 ✗로 알리고 저장하지 않는다", status.innerText.includes("✗") && plugin.settings.classifyTemplate === tpl, status.innerText);
		input.focus();
		input.value = "시험용";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
		const suggest = Array.from(root.ownerDocument.querySelectorAll(".suggestion-container .suggestion-item")).map((e) => e.textContent);
		check("자동완성 목록이 뜬다", suggest.some((s) => s.includes("시험용 분류 템플릿")), suggest.slice(0, 3));
		input.value = tpl;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
		check("원래 경로로 돌아오면 다시 ✓", status.innerText.includes("✓"), status.innerText.split("\n")[0]);
	} finally {
		plugin.settings.classifyTemplate = saved;
		app.setting.close();
	}
	return H.done();
})()
