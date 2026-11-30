import { App, FuzzySuggestModal, PluginSettingTab, Setting, normalizePath } from "obsidian";
import { folderPaths } from "./vaultScope";
import type { SettingDefinitionItem } from "obsidian";
import type BookShelfPlugin from "./main";
import { ActivityStore } from "./activity";
import { FolderSuggest } from "./folderSuggest";
import { DONATE_URL, GITHUB_ISSUES_URL, KOFI_URL } from "./links";
import { t } from "./i18n";
import { defaultColumns, type ColumnConfig } from "./columns";
import { ColumnModal } from "./columnModal";

export const DEFAULT_READING_SOURCES = [
  "微信读书",
  "纸质书",
  "Kindle",
  "电子书",
  "听书",
  "其他",
];

/** 去空、去重；全空时回落到默认选项，避免下拉框没东西可选 */
export function normalizeReadingSources(raw: unknown): string[] {
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/\r?\n|,/)
      : [];
  const out: string[] = [];
  for (const value of values) {
    const s = String(value).trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out.length ? out : [...DEFAULT_READING_SOURCES];
}

export interface BookShelfSettings {
  folder: string;
  /** 这些目录及其子目录不按父目录合并，库内路径每行一个 */
  standaloneFolders: string;
  typeField: string;
  typeValue: string;
  statusField: string;
  coverField: string;
  authorField: string;
  translatorField: string;
  /** 上次用的视图模式，切一次就记住，重开也保持 */
  viewMode: "grid" | "list";
  /** 上次用的排序方式和方向，同样记住 */
  sortMode: string;
  sortDesc: boolean;
  enableDouban: boolean;
  enableWeread: boolean;
  coverFileName: string;
  /** 补全时把远程封面下载到书籍目录；关闭则保留在线链接 */
  downloadCover: boolean;
  requireDesc: boolean;
  defaultFrontmatter: string;
  /** 阅读活动记录（按天累计，插件自动维护） */
  activity: ActivityStore;
  /** 批量同步写入不计入阅读记录 */
  skipBatchSync: boolean;
  /** 统计目录，留空 = 用书架目录 */
  trackFolder: string;
  /** 统计只认这个字段（留空 = 只按目录） */
  trackTypeField: string;
  /** 统计只认这些值，逗号分隔 */
  trackTypeValue: string;
  /** 新建书籍时写入 type 的值，留空则不写 */
  newNoteType: string;
  /** 列表里点「阅读途径」时可选的选项，一行一个 */
  readingSources: string[];
  /** 列表视图的列配置（含别名、显隐、顺序）；在书架工具栏的「列」按钮里改 */
  columns: ColumnConfig[];
}

export const DEFAULT_SETTINGS: BookShelfSettings = {
  folder: "Books",
  standaloneFolders: "",
  typeField: "type",
  typeValue: "",
  statusField: "readingStatus",
  coverField: "cover",
  authorField: "author",
  translatorField: "translator",
  viewMode: "grid",
  sortMode: "mtime",
  sortDesc: true,
  enableDouban: true,
  enableWeread: true,
  coverFileName: "cover.jpg",
  downloadCover: false,
  requireDesc: false,
  defaultFrontmatter: "",
  /** 新建书籍时写入 type 的值，留空则不写 */
  newNoteType: "",
  readingSources: [...DEFAULT_READING_SOURCES],
  activity: { days: {}, since: 0 },
  skipBatchSync: true,
  trackFolder: "",
  trackTypeField: "",
  trackTypeValue: "",
  columns: defaultColumns(),
};

// 这些是 frontmatter 字段名/值的示例，必须保持小写，故用常量绕开 UI 文案大小写规则
const PLACEHOLDER_TYPE_FIELD = "type";
const PLACEHOLDER_DEFAULT_FM = "type: book";
const PLACEHOLDER_NEW_TYPE = "book";

class StandaloneFolderPicker extends FuzzySuggestModal<string> {
  constructor(app: App, private readonly folders: string[], private readonly onPick: (value: string) => void) {
    super(app);
    this.setPlaceholder(t("搜索库内文件夹…"));
  }

  getItems(): string[] { return this.folders; }
  getItemText(path: string): string { return path; }
  onChooseItem(path: string): void { this.onPick(path); }
}

export class BookShelfSettingTab extends PluginSettingTab {
  plugin: BookShelfPlugin;

  constructor(app: App, plugin: BookShelfPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /**
   * Obsidian 1.13+ 的声明式设置 API。返回空数组表示仍由 display() 渲染，
   * 旧版本不会调用这个方法，行为不变。
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [];
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName(t("书架收录")).setHeading();

    new Setting(containerEl)
      .setName(t("书籍目录"))
      .setDesc(t("书架只从这里及其子目录收录笔记。留空则扫描整个库。"))
      .addText((tc) => {
        tc.setPlaceholder("Books")
          .setValue(this.plugin.settings.folder)
          .onChange(async (v) => {
            this.plugin.settings.folder = v.trim();
            await this.plugin.saveSettings();
          });
        new FolderSuggest(this.app, tc.inputEl, (v) => {
          this.plugin.settings.folder = v;
          void this.plugin.saveSettings();
        });
      });

    const standalone = new Setting(containerEl).setName(t("逐篇展示的目录"));
    const updateStandaloneDescription = () => standalone.setDesc(
      this.plugin.settings.standaloneFolders.trim()
        ? t("每行一个目录，含下级目录。同一分类下的书会分别收录，类型筛选仍生效。")
        : t("尚未配置：子目录默认只显示一本。微信读书按分类同步时，请添加同步总目录，无需逐个添加分类。")
    );
    updateStandaloneDescription();
    standalone.addTextArea((tc) => {
      const save = async (value: string) => {
        this.plugin.settings.standaloneFolders = value;
        updateStandaloneDescription();
        await this.plugin.saveSettings();
      };
      tc.setPlaceholder(t("每行一个目录；留空不启用"))
        .setValue(this.plugin.settings.standaloneFolders)
        .onChange(save);
      standalone.addButton((button) => button.setButtonText(t("添加目录…")).onClick(() => {
        const root = normalizePath(this.plugin.settings.folder || "/").replace(/\/$/, "");
        const dirs = folderPaths(this.app).filter((p) => !root || p === root || p.startsWith(`${root}/`));
        new StandaloneFolderPicker(this.app, dirs, (path) => {
          const current = tc.getValue().trim();
          if (current.split(/\r?\n/).some((line) => normalizePath(line.trim()) === path)) return;
          const next = current ? `${current}\n${path}` : path;
          tc.setValue(next);
          void save(next);
        }).open();
      }));
    });

    new Setting(containerEl)
      .setName(t("类型字段 / 值"))
      .setDesc(
        t("左边填笔记属性名，右边填允许的值（多个用逗号分隔）。右边留空就不按类型筛选。")
      )
      .addText((tc) =>
        tc
          // frontmatter 字段名示例，保持小写
          .setPlaceholder(PLACEHOLDER_TYPE_FIELD)
          .setValue(this.plugin.settings.typeField)
          .onChange(async (v) => {
            this.plugin.settings.typeField = v.trim();
            await this.plugin.saveSettings();
          })
      )
      .addText((tc) =>
        tc
          .setPlaceholder(t("留空 = 不过滤；多个用逗号分隔"))
          .setValue(this.plugin.settings.typeValue)
          .onChange(async (v) => {
            this.plugin.settings.typeValue = v.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName(t("书架显示与编辑")).setHeading();

    new Setting(containerEl)
      .setName(t("列表显示的列"))
      .setDesc(t("调整列表的列名、顺序和显示项，也可以添加笔记属性。"))
      .addButton((bc) =>
        bc.setButtonText(t("配置列…")).onClick(() => new ColumnModal(this.app, this.plugin).open())
      );

    new Setting(containerEl)
      .setName(t("阅读途径选项"))
      .setDesc(t("列表里点「阅读途径」时出现的选项，一行一个"))
      .addTextArea((tc) => {
        tc.setValue((this.plugin.settings.readingSources ?? []).join("\n"))
          .onChange(async (v) => {
            this.plugin.settings.readingSources = normalizeReadingSources(v);
            await this.plugin.saveSettings();
          });
        tc.inputEl.rows = 6;
      });

    const mappings = containerEl.createEl("details", { cls: "bs-settings-mappings" });
    mappings.createEl("summary", { text: t("笔记属性映射（高级）") });

    new Setting(mappings)
      .setName(t("阅读状态字段"))
      .setDesc(
        t("书架的状态标签、筛选，以及统计里的「读完 / 在读」都按这个字段判断。识别 想读 / 在读 / 读完 / 弃读（也认 读过、已读、阅读中等别名）。新建书籍默认写「想读」")
      )
      .addText((tc) =>
        tc
          .setValue(this.plugin.settings.statusField)
          .onChange(async (v) => {
            this.plugin.settings.statusField = v.trim() || "readingStatus";
            await this.plugin.saveSettings();
          })
      );

    new Setting(mappings)
      .setName(t("封面字段"))
      .setDesc(t("默认 cover，值可以是远程 URL 或库内路径"))
      .addText((tc) =>
        tc
          .setValue(this.plugin.settings.coverField)
          .onChange(async (v) => {
            this.plugin.settings.coverField = v.trim() || "cover";
            await this.plugin.saveSettings();
          })
      );

    new Setting(mappings)
      .setName(t("作者字段"))
      .setDesc(t("默认 author"))
      .addText((tc) =>
        tc
          .setValue(this.plugin.settings.authorField)
          .onChange(async (v) => {
            this.plugin.settings.authorField = v.trim() || "author";
            await this.plugin.saveSettings();
          })
      );

    new Setting(mappings)
      .setName(t("译者字段"))
      .setDesc(t("默认 translator，存成数组；没译者时不写这个键"))
      .addText((tc) =>
        tc
          .setValue(this.plugin.settings.translatorField)
          .onChange(async (v) => {
            this.plugin.settings.translatorField = v.trim() || "translator";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName(t("封面与资料补全")).setHeading();

    new Setting(containerEl)
      .setName(t("封面文件名"))
      .setDesc(t("同目录下这个文件优先作为封面，不依赖 frontmatter 的 cover"))
      .addText((tc) =>
        tc
          .setValue(this.plugin.settings.coverFileName)
          .onChange(async (v) => {
            this.plugin.settings.coverFileName = v.trim() || "cover.jpg";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("下载封面到书籍目录"))
      .setDesc(
        t(
          "关闭时只记图片链接，目录更干净；开启后把封面存成同目录的 cover 文件，断网也能显示"
        )
      )
      .addToggle((tc) =>
        tc
          .setValue(this.plugin.settings.downloadCover === true)
          .onChange(async (v) => {
            this.plugin.settings.downloadCover = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("把简介算作缺项"))
      .setDesc(
        t("关闭时只有缺封面或缺作者才显示「补全」。微信读书笔记一般不带简介，建议关闭")
      )
      .addToggle((tc) =>
        tc.setValue(this.plugin.settings.requireDesc).onChange(async (v) => {
          this.plugin.settings.requireDesc = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName(t("新建书籍")).setHeading();

    new Setting(containerEl)
      .setName(t("新建书籍的默认属性"))
      .setDesc(
        t("每行一个 key: value，新建书籍时写进 frontmatter。不需要就留空")
      )
      .addTextArea((tc) =>
        tc
          // frontmatter 示例，保持小写
          .setPlaceholder(PLACEHOLDER_DEFAULT_FM)
          .setValue(this.plugin.settings.defaultFrontmatter)
          .onChange(async (v) => {
            this.plugin.settings.defaultFrontmatter = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("新建书籍的类型值"))
      .setDesc(
        t("新建时写进 type 字段的值，例如 book。留空则不写这个字段（配合上面的「类型字段 / 值」做筛选）")
      )
      .addText((tc) =>
        tc
          // 字段值示例，保持小写
          .setPlaceholder(PLACEHOLDER_NEW_TYPE)
          .setValue(this.plugin.settings.newNoteType)
          .onChange(async (v) => {
            this.plugin.settings.newNoteType = v.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName(t("在线搜书来源")).setHeading();

    new Setting(containerEl)
      .setName(t("搜书用微信读书"))
      .setDesc(t("用于在线搜索书籍资料，不影响已同步到库里的微信读书笔记。"))
      .addToggle((tc) =>
        tc.setValue(this.plugin.settings.enableWeread).onChange(async (v) => {
          this.plugin.settings.enableWeread = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName(t("搜书用豆瓣"))
      .setDesc(
        t("英文书和冷门书靠它，还能补 ISBN / 页数 / 出版年。两个开关都关掉就搜不到东西")
      )
      .addToggle((tc) =>
        tc.setValue(this.plugin.settings.enableDouban).onChange(async (v) => {
          this.plugin.settings.enableDouban = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl).setName(t("阅读统计")).setHeading();

    new Setting(containerEl)
      .setName(t("统计目录"))
      .setDesc(
        t("留空 = 跟上面「书籍目录」一致（统计读书）。想统计写作就把这里填成 Content，热力图会变成“今天写了东西没有”")
      )
      .addText((tc) => {
        tc.setPlaceholder(t("留空 = 书架目录"))
          .setValue(this.plugin.settings.trackFolder)
          .onChange(async (v) => {
            this.plugin.settings.trackFolder = v.trim();
            await this.plugin.saveSettings();
            this.plugin.refreshStats();
          });
        new FolderSuggest(this.app, tc.inputEl, (v) => {
          this.plugin.settings.trackFolder = v;
          void this.plugin.saveSettings().then(() => this.plugin.refreshStats());
        });
      });

    new Setting(containerEl)
      .setName(t("统计的类型字段 / 值"))
      .setDesc(
        t("只想统计特定类型的笔记时填，例如字段 type、值 books-summary, book。留空 = 目录下所有笔记都算")
      )
      .addText((tc) =>
        tc
          .setPlaceholder(t("留空 = 不过滤"))
          .setValue(this.plugin.settings.trackTypeField)
          .onChange(async (v) => {
            this.plugin.settings.trackTypeField = v.trim();
            await this.plugin.saveSettings();
          })
      )
      .addText((tc) =>
        tc
          .setPlaceholder(t("留空 = 不过滤"))
          .setValue(this.plugin.settings.trackTypeValue)
          .onChange(async (v) => {
            this.plugin.settings.trackTypeValue = v.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(t("批量同步不计入"))
      .setDesc(t("2 秒内 5 个以上文件同时变更，判定为同步任务写入，不记为阅读"))
      .addToggle((tc) =>
        tc.setValue(this.plugin.settings.skipBatchSync).onChange(async (v) => {
          this.plugin.settings.skipBatchSync = v;
          await this.plugin.saveSettings();
        })
      );

    this.renderSupport(containerEl);
  }

  /** 反馈与赞赏：只放设置页，不做弹窗（Obsidian 审稿不接受弹窗式打赏） */
  private renderSupport(containerEl: HTMLElement) {
    new Setting(containerEl).setName(t("支持与反馈")).setHeading();

    new Setting(containerEl)
      .setName(t("反馈问题"))
      .setDesc(
        t("用着有问题、想提需求，去 GitHub Issues 留一句；能附上 Obsidian 版本和报错就更好查")
      )
      .addButton((bc) =>
        bc.setButtonText("Issues").onClick(() => window.open(GITHUB_ISSUES_URL))
      );

    new Setting(containerEl)
      .setName(t("打赏"))
      .setDesc(KOFI_URL ? t("插件免费、代码开源。觉得有用就请我喝杯咖啡，帮我把它继续做下去") : t("插件免费、代码开源。觉得有用就请我喝杯咖啡（微信赞赏码在项目主页）"))
      .addButton((bc) => {
        bc.buttonEl.addClass("bs-donate-btn");
        bc.setButtonText("Buy me a coffee").onClick(() =>
          window.open(KOFI_URL || DONATE_URL)
        );
      });
  }
}
