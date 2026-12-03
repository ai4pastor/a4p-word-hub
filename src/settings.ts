import { App, PluginSettingTab, Setting, TFolder } from "obsidian";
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

		this.pkmSection(containerEl);
		this.excludeSection(containerEl);
		this.valuesSection(containerEl);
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
