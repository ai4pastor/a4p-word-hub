// 값 노트 보호 · 되돌리기 기록 — 폴더 이름을 바꿔도 설정이 따라간다 · PKM 폴더를 잃으면 고치기를 막는다 · 이름 바꾼 노트도 되돌린다
// 임시 폴더 하나를 만들어 쓰고, 끝나면 휴지통으로 보낸다(영구 삭제 아님).
(async () => {
	const { plugin, check, note, read, waitFor, sleep, DIR } = H;
	if (!(await H.ready(["분류 B 값 있음"]))) return H.done();
	// 설정 객체는 밖에서 바뀌면 통째로 새것이 된다 — 늘 plugin.settings에서 꺼내 쓴다
	const saved = { pkmFolder: plugin.settings.pkmFolder, excludeFolders: plugin.settings.excludeFolders.slice() };
	const config = () => JSON.stringify([plugin.settings.pkmFolder, plugin.settings.excludeFolders]);
	const dirA = `${DIR}/임시 빼고 볼 폴더 가`;
	const dirB = `${DIR}/임시 빼고 볼 폴더 나`;
	const target = note("분류 B 값 있음");
	const movedTo = `${DIR}/분류 B 이름 바꿈.md`;
	const original = await read(target);
	try {
		// ── 빼고 볼 폴더의 이름이 바뀌어도 보호가 따라간다 ──
		for (const d of [dirA, dirB]) {
			const old = app.vault.getAbstractFileByPath(d);
			if (old) await app.vault.trash(old, true);
		}
		await app.vault.createFolder(dirA);
		await app.vault.create(`${dirA}/안의 노트.md`, "---\ntags:\n  - 임시\n---\n빼고 볼 폴더 안의 노트\n");
		plugin.settings.excludeFolders = [...saved.excludeFolders, dirA];
		await plugin.saveSettings(true);
		await waitFor(() => plugin.store.state === "ready");
		check("빼고 볼 폴더의 노트는 범위 밖", !plugin.store.inScope(`${dirA}/안의 노트.md`) && !plugin.store.index.get(`${dirA}/안의 노트.md`));
		await app.fileManager.renameFile(app.vault.getAbstractFileByPath(dirA), dirB);
		await sleep(700);
		check("폴더 이름을 바꾸면 설정의 경로도 따라 바뀐다", plugin.settings.excludeFolders.includes(dirB) && !plugin.settings.excludeFolders.includes(dirA), plugin.settings.excludeFolders);
		check("이름이 바뀐 뒤에도 그 안의 노트는 범위 밖(색인에 안 들어온다)", !plugin.store.inScope(`${dirB}/안의 노트.md`) && !plugin.store.index.get(`${dirB}/안의 노트.md`));
		const onDisk = JSON.parse(await app.vault.adapter.read(`${plugin.manifest.dir}/data.json`));
		check("바뀐 경로가 설정 파일에도 저장된다", onDisk.excludeFolders.includes(dirB), onDisk.excludeFolders);

		// ── PKM 폴더를 잃으면(없는 경로) 고치기 · 휴지통을 막는다 ──
		// 허브가 저장한 것을 「밖에서 바뀐 설정」으로 다시 읽어도 화면 · 설정을 흔들지 않는다
		const settingsObj = plugin.settings;
		await plugin.saveSettings(false);
		await sleep(1200);
		check("자기가 저장한 설정을 다시 읽어 들이지 않는다(설정 객체가 그대로)", plugin.settings === settingsObj);

		plugin.settings.pkmFolder = "없는 폴더 — 허브 확인용";
		await plugin.saveSettings(false);
		await sleep(300);
		check("PKM 폴더가 없음을 알아챈다", plugin.store.pkmMissing(), plugin.settings.pkmFolder);
		const wrote = await plugin.actions.now(target, [{ kind: "tagAdd", value: "허브막힘확인" }], "막힘 확인");
		check("그동안은 노트를 고치지 않는다", wrote === false && (await read(target)) === original);
		plugin.actions.trashNotes([target]);
		await sleep(200);
		check("휴지통 창도 뜨지 않는다", !document.querySelector(".modal.a4p-hub-trash"));
		plugin.settings.pkmFolder = saved.pkmFolder;
		await plugin.saveSettings(false);
		await sleep(300);
		check("폴더를 되찾으면 풀린다", !plugin.store.pkmMissing());

		// ── 고친 뒤 이름을 바꾼 노트도 되돌린다 ──
		const ok = await plugin.actions.now(target, [{ kind: "tagAdd", value: "허브이름확인" }], "#허브이름확인 더하기");
		check("태그를 더한다", ok && (await read(target)).includes("허브이름확인"));
		await app.fileManager.renameFile(app.vault.getAbstractFileByPath(target), movedTo);
		await sleep(700);
		const last = await plugin.writer.last();
		check("되돌리기 기록의 경로가 새 이름을 따라간다", last && last.items.length === 1 && last.items[0].path === movedTo, last?.items.map((i) => i.path));
		await H.undo();
		check("이름이 바뀐 노트도 되돌린다(원문과 글자까지 같음)", (await read(movedTo)) === original);
	} finally {
		const moved = app.vault.getAbstractFileByPath(movedTo);
		if (moved) {
			await app.fileManager.renameFile(moved, target);
			await sleep(500);
		}
		plugin.settings.pkmFolder = saved.pkmFolder;
		plugin.settings.excludeFolders = saved.excludeFolders.slice();
		await plugin.saveSettings(true);
		for (const d of [dirA, dirB]) {
			const f = app.vault.getAbstractFileByPath(d);
			if (f) await app.vault.trash(f, true);
		}
		await waitFor(() => plugin.store.state === "ready");
		await H.closeModals();
	}
	check("끝난 뒤 시험 노트는 원래 이름 · 원문 그대로", (await read(target)) === original);
	await sleep(600);
	check("끝난 뒤 설정은 원래대로", config() === JSON.stringify([saved.pkmFolder, saved.excludeFolders]), config());
	return H.done();
})()
