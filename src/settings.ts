import { App, PluginSettingTab, Setting, TFolder } from "obsidian";
import { canonCovers, canonDrift, describeCanon } from "./dashboard";
import { FileSuggest } from "./file-suggest";
import { FolderSuggest } from "./folder-suggest";
import type WordHubPlugin from "./main";
import { describeTaxonomy, totalEntries } from "./taxonomy";
import { isUnder, nfc, normalizeFolder } from "./text";
import { AXES, AXIS_WORD, AxisId, DEFAULT_PROPS } from "./types";

/** 설정 화면 — 경로 칸에는 자동완성과 「검증」 단추를 붙인다. */
export class HubSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: WordHubPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("a4p-hub-settings");

		// 허브에서 톱니를 눌러 들어오면 허브 창이 닫힌다 — 설정을 고친 뒤 바로 돌아갈 길
		new Setting(containerEl)
			.setName("WORD 허브")
			.setDesc("설정을 고친 뒤 여기서 바로 허브를 엽니다. 평소에는 왼쪽 띠의 허브 아이콘이나 명령 「WORD 허브 열기」로 엽니다.")
			.addButton((b) =>
				b
					.setButtonText("허브 열기")
					.setCta()
					.onClick(() => {
						(this.app as unknown as { setting?: { close(): void } }).setting?.close?.();
						this.plugin.openModal();
					}),
			);

		this.pkmSection(containerEl);
		this.excludeSection(containerEl);
		this.valuesSection(containerEl);
		this.classifySection(containerEl);
		this.namesSection(containerEl);
	}

	private folderExists(path: string): boolean {
		return this.app.vault.getAbstractFileByPath(path) instanceof TFolder;
	}

	private countNotes(folder: string): number {
		let n = 0;
		for (const f of this.app.vault.getMarkdownFiles()) if (isUnder(nfc(f.path), folder)) n++;
		return n;
	}

	// ── PKM 폴더 ───────────────────────────────────────────

	private pkmSection(el: HTMLElement): void {
		new Setting(el).setName("PKM 폴더").setHeading();
		const status = createDiv({ cls: "a4p-hub-status" });

		const verify = (path: string): void => {
			status.empty();
			status.removeClass("is-ok", "is-bad");
			if (!path) {
				status.setText("폴더를 고르면 그 안의 값 노트를 읽습니다.");
				return;
			}
			if (!this.folderExists(path)) {
				status.addClass("is-bad");
				status.setText(`✗ 「${path}」 폴더가 볼트에 없습니다.`);
				return;
			}
			const tax = this.plugin.store.previewTaxonomy(path);
			const total = totalEntries(tax);
			const notes = this.countNotes(path);
			if (total === 0) {
				status.addClass("is-bad");
				status.setText(`✗ 노트 ${notes}개 중 값 노트를 찾지 못했습니다. 값 노트 이름이 📩 · 🏷️ · 📝 · 🔖로 시작하는지, 폴더가 맞는지 확인해 주세요.`);
				return;
			}
			status.addClass("is-ok");
			const rest = notes - total - tax.groupEntries.size;
			status.setText(`✓ ${describeTaxonomy(tax)}개를 읽었습니다${rest > 0 ? ` · 값이 아닌 노트 ${rest}개는 건너뜀` : ""}`);
			const missing = AXES.filter((a) => tax.entries[a].length === 0);
			if (missing.length > 0) {
				status.createDiv({ text: `※ ${missing.map((a) => AXIS_WORD[a]).join(" · ")} 값은 찾지 못했습니다. 이름 앞 기호가 없는 값은 노트에서 쓰인 속성으로 정합니다(창을 열면 반영).` });
			}
		};

		new Setting(el)
			.setName("값 노트가 모인 폴더")
			.setDesc("World · Outcome · Route · D 값 노트(📩 · 🏷️ · 📝 · 🔖로 시작)가 들어 있는 폴더. 안이 축별 폴더로 나뉘어 있어도, 한데 섞여 있어도 됩니다.")
			.addText((text) => {
				text.setPlaceholder("예: 900. 설정/910. PKM").setValue(this.plugin.settings.pkmFolder);
				const save = async (raw: string) => {
					const path = normalizeFolder(raw);
					// 자동완성이 focus 때 input을 한 번 흘린다 — 실제로 바뀐 때만 저장한다
					if (path === this.plugin.settings.pkmFolder) return;
					// 치는 도중의 글자(아직 없는 폴더)는 저장하지 않는다 — 글자마다 볼트를 다시 읽지 않게
					if (path && !this.folderExists(path)) {
						verify(path);
						return;
					}
					this.plugin.settings.pkmFolder = path;
					await this.plugin.saveSettings(true);
					verify(path);
				};
				text.onChange((v) => void save(v));
				new FolderSuggest(this.app, text.inputEl, (folder) => void save(folder.path));
			})
			.addButton((b) =>
				b
					.setButtonText("검증")
					.setTooltip("폴더가 있는지, 값 노트가 몇 개인지 확인")
					.onClick(() => verify(this.plugin.settings.pkmFolder)),
			);
		el.appendChild(status);
		verify(this.plugin.settings.pkmFolder);
		this.dashboardSetting(el);
	}

	/** 속성값 대시보드 — 분류 체계의 정본 목록을 적어 둔 노트. 읽기만 한다 */
	private dashboardSetting(el: HTMLElement): void {
		const status = createDiv({ cls: "a4p-hub-status" });
		const store = this.plugin.store;
		const word = (a: AxisId) => (a === "D" ? this.plugin.settings.dName || AXIS_WORD.D : AXIS_WORD[a]);
		const some = (list: string[]) => `${list.slice(0, 6).join(" · ")}${list.length > 6 ? ` … 외 ${list.length - 6}개` : ""}`;

		// 노트를 읽는 동안 다른 경로를 또 확인하면 나중 것만 보인다
		let round = 0;
		const verify = async (path: string): Promise<void> => {
			const mine = ++round;
			const file = store.dashboardFile(path);
			const canon = file ? await store.readCanon(path) : null;
			if (mine !== round) return;
			status.empty();
			status.removeClass("is-ok", "is-bad");
			if (!path.trim()) {
				status.setText("대시보드 노트를 고르면 거기 적힌 값 목록을 기준으로 「대시보드에 없는 값」을 점검에서 가려 봅니다. 비워 두면 PKM 폴더의 값 노트만 기준으로 봅니다.");
				return;
			}
			if (!file) {
				status.addClass("is-bad");
				status.setText(`✗ 「${path}」 노트가 볼트에 없습니다.`);
				return;
			}
			if (!canon || canon.total === 0) {
				status.addClass("is-bad");
				status.setText("✗ 이 노트에서 값을 찾지 못했습니다. 값을 [[📩 101 조직신학]]처럼 링크로 적었는지 확인해 주세요.");
				return;
			}
			status.addClass("is-ok");
			status.setText(`✓ ${describeCanon(canon, word)}개를 읽었습니다`);
			const line = (text: string) => status.createDiv({ text });
			const skipped = AXES.filter((a) => !canonCovers(canon, a));
			if (skipped.length > 0) line(`※ ${skipped.map(word).join(" · ")} 값은 이 노트에서 찾지 못했습니다 — 그 축은 견주지 않습니다.`);
			// PKM 폴더의 값 노트와 견준다(창을 열지 않아도 알 수 있는 만큼)
			const pkm = this.plugin.settings.pkmFolder;
			if (pkm && this.folderExists(pkm)) {
				const tax = store.previewTaxonomy(pkm);
				tax.canon = canon;
				const drift = canonDrift(tax);
				const extra = AXES.flatMap((a) => drift.extra[a]);
				const missing = AXES.flatMap((a) => drift.missing[a]);
				if (extra.length > 0) line(`※ 값 노트는 있는데 대시보드에 없는 값 ${extra.length}개: ${some(extra)}`);
				if (missing.length > 0) line(`※ 대시보드에는 있는데 값 노트가 없는 값 ${missing.length}개: ${some(missing)}`);
				if (extra.length + missing.length === 0) line("※ PKM 폴더의 값 노트와 대시보드가 서로 맞습니다.");
			}
			line("※ 노트에 쓰인 값 가운데 대시보드에 없는 것은 허브의 점검 → 「대시보드에 없는 값」에서 모아 봅니다.");
		};

		new Setting(el)
			.setName("속성값 대시보드 노트")
			.setDesc(
				"분류 체계의 정본 목록을 적어 둔 노트 — 값을 [[📩 101 조직신학]]처럼 링크로 적은 것. 정해 두면 이 목록에 없는 값(예: AI가 분류하다 지어낸 값)을 점검에서 가려 볼 수 있습니다. 이 노트는 읽기만 하고 고치지 않습니다. 비워 두면 쓰지 않습니다.",
			)
			.addText((text) => {
				text.setPlaceholder("예: 900. 설정/WORD 속성값 대시보드.md").setValue(this.plugin.settings.dashboardNote);
				const save = async (raw: string) => {
					const path = nfc(raw.trim());
					if (path === this.plugin.settings.dashboardNote) {
						await verify(path);
						return;
					}
					// 치는 도중의 글자(아직 없는 노트)는 저장하지 않는다
					if (path && !store.dashboardFile(path)) {
						await verify(path);
						return;
					}
					this.plugin.settings.dashboardNote = path;
					await this.plugin.saveSettings(true);
					await verify(path);
				};
				text.onChange((v) => void save(v));
				new FileSuggest(
					this.app,
					text.inputEl,
					(file) => void save(file.path),
					(file) => /대시보드|dashboard|속성값/i.test(file.basename),
				);
			})
			.addButton((b) =>
				b
					.setButtonText("검증")
					.setTooltip("대시보드 노트가 있는지, 값을 몇 개 읽었는지, PKM 폴더의 값 노트와 어긋난 곳이 있는지 확인")
					.onClick(() => void verify(this.plugin.settings.dashboardNote)),
			);
		el.appendChild(status);
		void verify(this.plugin.settings.dashboardNote);
	}

	// ── 빼고 볼 폴더 ───────────────────────────────────────

	private excludeSection(el: HTMLElement): void {
		new Setting(el).setName("빼고 볼 폴더").setHeading();
		el.createEl("p", {
			cls: "setting-item-description a4p-hub-desc",
			text: "이 폴더들의 노트는 목록과 숫자에서 뺍니다. 값이 붙어 있지만 찾을 대상은 아닌 노트(예: 구절마다 노트가 하나씩 있는 성경 폴더 · 보관함)를 넣어 두면 결과가 묻히지 않습니다. PKM 폴더의 값 노트 자신은 늘 빠집니다.",
		});

		const listEl = el.createDiv({ cls: "a4p-hub-exlist" });
		const renderList = () => {
			listEl.empty();
			const list = this.plugin.settings.excludeFolders;
			if (list.length === 0) listEl.createDiv({ cls: "a4p-hub-status", text: "빼고 볼 폴더가 없습니다 — 볼트 전체를 봅니다." });
			for (const path of list) {
				const exists = this.folderExists(path);
				const s = new Setting(listEl).setName(path).setDesc(exists ? `노트 ${this.countNotes(path).toLocaleString()}개를 뺍니다` : "✗ 볼트에 없는 폴더입니다");
				s.settingEl.toggleClass("a4p-hub-missing", !exists);
				s.addExtraButton((b) =>
					b
						.setIcon("x")
						.setTooltip("목록에서 빼기 (폴더와 노트는 그대로)")
						.onClick(async () => {
							this.plugin.settings.excludeFolders = list.filter((x) => x !== path);
							await this.plugin.saveSettings(true);
							renderList();
						}),
				);
			}
		};
		renderList();

		let pending = "";
		const status = createDiv({ cls: "a4p-hub-status" });
		const add = async (raw: string, input?: HTMLInputElement) => {
			const path = normalizeFolder(raw);
			status.empty();
			status.removeClass("is-ok", "is-bad");
			if (!path) return;
			if (!this.folderExists(path)) {
				status.addClass("is-bad");
				status.setText(`✗ 「${path}」 폴더가 볼트에 없습니다.`);
				return;
			}
			if (this.plugin.settings.excludeFolders.includes(path)) {
				status.setText("이미 목록에 있는 폴더입니다.");
				return;
			}
			this.plugin.settings.excludeFolders = [...this.plugin.settings.excludeFolders, path];
			await this.plugin.saveSettings(true);
			pending = "";
			if (input) input.value = "";
			status.addClass("is-ok");
			status.setText(`✓ 「${path}」의 노트 ${this.countNotes(path).toLocaleString()}개를 빼고 봅니다.`);
			renderList();
		};

		new Setting(el)
			.setName("폴더 더하기")
			.setDesc("폴더를 고르고 「더하기」를 누릅니다. 「검증」은 폴더가 있는지와 노트 수만 보여 줍니다.")
			.addText((text) => {
				text.setPlaceholder("폴더 고르기").onChange((v) => (pending = v));
				new FolderSuggest(this.app, text.inputEl, (folder) => (pending = folder.path));
			})
			.addButton((b) =>
				b.setButtonText("검증").onClick(() => {
					const path = normalizeFolder(pending);
					status.empty();
					status.removeClass("is-ok", "is-bad");
					if (!path) status.setText("폴더를 먼저 골라 주세요.");
					else if (!this.folderExists(path)) {
						status.addClass("is-bad");
						status.setText(`✗ 「${path}」 폴더가 볼트에 없습니다.`);
					} else {
						status.addClass("is-ok");
						status.setText(`✓ 폴더가 있습니다 · 노트 ${this.countNotes(path).toLocaleString()}개`);
					}
				}),
			)
			.addButton((b) =>
				b
					.setButtonText("더하기")
					.setCta()
					.onClick(() => {
						const input = el.querySelector<HTMLInputElement>(".a4p-hub-addfolder input");
						void add(pending, input ?? undefined);
					}),
			)
			.settingEl.addClass("a4p-hub-addfolder");
		el.appendChild(status);
	}

	// ── 값 관리 ────────────────────────────────────────────

	private valuesSection(el: HTMLElement): void {
		new Setting(el).setName("값 관리").setHeading();
		new Setting(el)
			.setName("값 관리 잠금")
			.setDesc(
				"켜면 허브에서 값 자체를 바꾸는 일(새 값 만들기 · 값 이름 바꾸기 · 다른 값에 합치기)을 막습니다. 값 목록의 정본을 따로 관리하는 볼트에서 켜 두세요. 노트 하나하나의 값을 고치는 일은 그대로 할 수 있습니다.",
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.lockValues).onChange(async (v) => {
					this.plugin.settings.lockValues = v;
					await this.plugin.saveSettings(false);
					this.plugin.refreshViews();
				}),
			);

		new Setting(el).setName("노트 관리").setHeading();
		new Setting(el)
			.setName("노트 하나는 바로 휴지통으로")
			.setDesc(
				"켜면 노트 하나를 휴지통으로 옮길 때 목록 창을 띄우지 않고 바로 옮깁니다 — 읽으면서 하나씩 치울 때 편합니다. 옮긴 직후의 알림이나 허브 위쪽의 「되살리기」로 제자리에 되돌릴 수 있습니다(옵시디언을 껐다 켠 뒤에는 휴지통에서 꺼내야 합니다). 끄면 하나를 옮길 때도 먼저 보여 줍니다. 여러 노트는 늘 목록을 먼저 보여 줍니다. 어느 쪽이든 영구 삭제는 하지 않습니다.",
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.quickTrash).onChange(async (v) => {
					this.plugin.settings.quickTrash = v;
					await this.plugin.saveSettings(false);
				}),
			);
	}

	// ── 분류 템플릿 ────────────────────────────────────────

	private classifySection(el: HTMLElement): void {
		new Setting(el).setName("분류 템플릿").setHeading();
		el.createEl("p", {
			cls: "setting-item-description a4p-hub-desc",
			text: "WORD 분류 템플릿(Templater 템플릿 노트)을 골라 두면, 허브에서 노트를 골라 「템플릿으로 분류」를 실행할 수 있습니다 — 값 없는 노트를 분류하거나, 이미 분류한 노트를 다시 분류할 때. 템플릿을 노트마다 돌려 제안을 받고, 제안을 먼저 보여 드린 뒤 「적용」을 누른 노트만 고칩니다. 허브가 밖으로 보내는 것은 없습니다 — AI 요청과 그 비용은 템플릿이 하는 일입니다.",
		});
		const status = createDiv({ cls: "a4p-hub-status" });
		const runner = this.plugin.runner;

		// 템플릿을 읽는 동안 다른 경로를 또 확인하면 나중 것만 보인다
		let round = 0;
		const verify = async (path: string): Promise<void> => {
			const mine = ++round;
			const st = runner.status(path);
			const scan = st.template ? await runner.scan(st.template) : null;
			if (mine !== round) return;
			status.empty();
			status.removeClass("is-ok", "is-bad");
			if (!path.trim()) {
				status.setText("템플릿을 고르지 않았습니다 — 「템플릿으로 분류」 단추는 보이지 않습니다.");
				return;
			}
			if (!st.template || !scan) {
				status.addClass("is-bad");
				status.setText(`✗ 「${path}」 노트가 볼트에 없습니다.`);
				return;
			}
			status.toggleClass("is-ok", st.ok);
			status.toggleClass("is-bad", !st.ok);
			status.setText(st.ok ? `✓ 템플릿 「${st.template.basename}」을 찾았습니다 · Templater 켜짐` : `✗ ${st.reason}`);
			const line = (text: string) => status.createDiv({ text });
			line(
				scan.hosts.length > 0
					? `※ 실행하면 노트 내용이 밖으로 나갑니다 → ${scan.hosts.join(" · ")} (비용은 템플릿에 적어 둔 열쇠로 청구)`
					: scan.requests
						? "※ 밖으로 요청을 보내는 부분이 있지만, 어디로 보내는지는 읽어 내지 못했습니다."
						: "※ 템플릿 글에 밖으로 나가는 주소는 보이지 않습니다(글자로 적힌 주소만 살핍니다).",
			);
			if (scan.external) line("※ 다른 스크립트 · 템플릿을 불러 씁니다 — 그 안에서 하는 일은 살펴보지 못했습니다.");
			if (!scan.writesFrontmatter) line("※ 속성을 쓰는 부분을 찾지 못했습니다 — 허브가 제안을 받지 못할 수 있습니다.");
			if (scan.otherWrites) line("※ 속성 말고 노트 · 파일을 직접 고치는 부분이 있습니다 — 그런 쓰기는 미리 보여 주거나 되돌릴 수 없습니다.");
			if (scan.prompts) line("※ 실행 중에 물어보는 창을 띄우는 템플릿입니다 — 여러 노트에 돌리면 노트마다 답해야 합니다.");
		};

		new Setting(el)
			.setName("분류 템플릿 노트")
			.setDesc("홈페이지 WORD 생성기가 만든 「Template-WORD-분류법」처럼, 실행하면 노트의 world · outcome · route · doctrine · tags 속성을 정하는 템플릿. 비워 두면 이 기능을 쓰지 않습니다.")
			.addText((text) => {
				text.setPlaceholder("예: 900. 설정/901. Templates/Template-WORD-분류법.md").setValue(this.plugin.settings.classifyTemplate);
				const save = async (raw: string) => {
					const path = nfc(raw.trim());
					if (path === this.plugin.settings.classifyTemplate) {
						await verify(path);
						return;
					}
					// 치는 도중의 글자(아직 없는 노트)는 저장하지 않는다
					if (path && !runner.templateFile(path)) {
						await verify(path);
						return;
					}
					this.plugin.settings.classifyTemplate = path;
					await this.plugin.saveSettings(false);
					this.plugin.refreshViews();
					await verify(path);
				};
				text.onChange((v) => void save(v));
				new FileSuggest(
					this.app,
					text.inputEl,
					(file) => void save(file.path),
					(file) => /templat|템플릿/i.test(file.path),
				);
			})
			.addButton((b) =>
				b
					.setButtonText("검증")
					.setTooltip("템플릿 노트가 있는지, Templater가 켜져 있는지, 템플릿이 어디로 요청을 보내는지 확인")
					.onClick(() => void verify(this.plugin.settings.classifyTemplate)),
			);
		el.appendChild(status);
		void verify(this.plugin.settings.classifyTemplate);
	}

	// ── 이름 ──────────────────────────────────────────────

	private namesSection(el: HTMLElement): void {
		new Setting(el).setName("속성 이름").setHeading();
		el.createEl("p", {
			cls: "setting-item-description a4p-hub-desc",
			text: "노트 머리말(속성)에서 네 축을 적는 이름입니다. 홈페이지 WORD 생성기로 만든 볼트는 바꿀 필요가 없습니다.",
		});

		const prop = (axis: AxisId | "tags", name: string) => {
			new Setting(el).setName(name).addText((text) => {
				text.setPlaceholder(DEFAULT_PROPS[axis]).setValue(this.plugin.settings.props[axis]);
				text.inputEl.addEventListener("change", async () => {
					const v = text.getValue().trim() || DEFAULT_PROPS[axis];
					text.setValue(v);
					if (v === this.plugin.settings.props[axis]) return;
					this.plugin.settings.props[axis] = v;
					await this.plugin.saveSettings(true);
				});
			});
		};
		prop("W", "World (영역)");
		prop("O", "Outcome (쓰임)");
		prop("R", "Route (단계)");
		prop("D", "D (주제)");
		prop("tags", "태그");

		new Setting(el)
			.setName("D축 이름")
			.setDesc("화면에 보일 D축 이름. 목회자 · 크리스천 유형은 Doctrine, 일반 · 학생 · 연구자 유형은 Discipline입니다.")
			.addText((text) => {
				text.setPlaceholder("Doctrine").setValue(this.plugin.settings.dName);
				text.inputEl.addEventListener("change", async () => {
					const v = text.getValue().trim() || "Doctrine";
					text.setValue(v);
					this.plugin.settings.dName = v;
					await this.plugin.saveSettings(false);
					this.plugin.refreshViews();
				});
			});
	}
}
