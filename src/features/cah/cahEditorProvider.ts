import * as vscode from "vscode";
import {
  describeCahRecordProblem,
  cloneCahRecord,
  computeCahCrc,
  parseCah,
  POWER_SLOTS,
  writeCah,
} from "../../formats/cah/cah";
import type { CahRecord, ParsedCah } from "../../formats/cah/cah";
import type { EntryLocator } from "../../services/entryLocator";
import type { GameLanguage } from "../../services/ini/gameLanguage";
import {
  listBlingOptions,
  readBlockAtLine,
  countSpentPoints,
} from "../../game/objects/cahSystem";
import type { HeroSystem } from "../../game/objects/cahSystem";
import { readInstalledHeroSystem } from "../../services/ini/readInstalledHeroSystem";
import type { SageIniDocuments } from "../../services/ini/sageIniDocuments";
import type { SageIniIndex } from "../../services/ini/sageIniIndex";
import { createParseCache } from "../../services/ini/workspaceText";
import { renderWebviewPage } from "../../platform/webview/webviewPage";
import {
  getPageBundleOptions,
  getPageBundleFolder,
} from "../../platform/webview/pageBundle";
import type {
  CahNotice,
  FromCahPage,
  HeroView,
} from "../../webview/cah/protocol";
import {
  addSnapshotView,
  backupSnapshot,
  createSnapshotDocument,
  isReadOnlyFile,
  readSnapshotSource,
  recordSnapshotEdit,
  redrawSnapshotViews,
  revertSnapshot,
  saveSnapshot,
} from "../../platform/webview/snapshotEditor";
import type {
  SnapshotDocument,
  SnapshotFormat,
} from "../../platform/webview/snapshotEditor";
import { describeError } from '../../core/errors';
import { l10n } from '../../core/l10n';

export const CAH_VIEW_TYPE = "bigfs.cahEditor";

const MAX_U32 = 0xffffffff;

interface PageMessage {
  kind: FromCahPage["kind"];
  index?: number;
  field?: string;
  value?: string;
}

export interface CahServices {
  documents: SageIniDocuments;
  index: SageIniIndex;
  gameLanguage: GameLanguage;
  locator: EntryLocator;
  extensionUri: vscode.Uri;
}

type CahDocument = SnapshotDocument<CahRecord> & { original: ParsedCah };

const CAH_FORMAT: SnapshotFormat<CahRecord> = {
  read: (bytes) => parseCah(bytes).record,
  write: (record) => {
    const problem = describeCahRecordProblem(record);

    if (problem) {
      throw new Error(problem);
    }
    return writeCah(record);
  },
};

const parseWholeNumber = (text: string | undefined, what: string): number => {
  const value = Number(text);

  if (!/^\d+$/.test((text ?? "").trim()) || value > MAX_U32) {
    throw new Error(vscode.l10n.t('{0} must be a whole number from 0 to {1}', what, MAX_U32));
  }
  return value;
};

const checkName = (text: string, what: string): string => {
  if (/[^\x01-\xff]/.test(text)) {
    throw new Error(
      vscode.l10n.t('{0} is stored one byte per character, so it cannot hold a NUL or characters beyond Latin-1', what),
    );
  }
  return text;
};

const toHex = (packed: number): string =>
  `#${(packed & 0xffffff).toString(16).padStart(6, "0")}`;

const toPacked = (previous: number, hex: string): number => {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    throw new Error(vscode.l10n.t('"{0}" is not a colour', hex));
  }
  return (((previous >>> 24) << 24) | Number.parseInt(hex.slice(1), 16)) >>> 0;
};

const renderHtml = (webview: vscode.Webview, extensionUri: vscode.Uri): string =>
  renderWebviewPage({
    ...getPageBundleOptions(extensionUri, webview, "cah"),
    style: `
  body { margin: 0; padding: 8px 14px; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  h2 { margin: 16px 0 6px; font-size: 1.1em; }
  input, select { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 3px 5px; font: inherit; }
  input[type=color] { padding: 0; width: 44px; height: 24px; }
  input[type=number] { width: 80px; }
  button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: none; padding: 2px 8px; border-radius: 2px; cursor: pointer; }
  button:disabled, input:disabled, select:disabled { opacity: 0.6; cursor: default; }
  table { border-collapse: collapse; }
  th { text-align: left; padding: 3px 8px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  td { padding: 3px 8px 3px 0; vertical-align: middle; }
  .grid { display: grid; grid-template-columns: max-content 1fr; gap: 6px 12px; align-items: center; max-width: 720px; }
  .muted { opacity: 0.7; }
  .bad { color: var(--vscode-editorWarning-foreground); }
  #banner { margin: 6px 0; padding: 6px 10px; border: 1px solid var(--vscode-panel-border); }
  #notice { position: fixed; bottom: 8px; left: 12px; right: 12px; padding: 6px 10px; background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
`,
    body: `<div id="banner" hidden></div>
<h2>${l10n.t('Hero')}</h2><div class="grid" id="hero"></div>
<h2>${l10n.t('Colours')}</h2><div class="grid" id="colors"></div>
<h2>${l10n.t('Attribute points')}</h2><div id="points" class="muted"></div>
<h2>${l10n.t('Powers')}</h2><table><thead><tr><th>${l10n.t('Slot')}</th><th>${l10n.t('Command button')}</th><th>${l10n.t('Level')}</th><th>${l10n.t('Power')}</th><th></th></tr></thead><tbody id="powers"></tbody></table>
<h2>${l10n.t('Bling and upgrades')}</h2><table><thead><tr><th>${l10n.t('Group')}</th><th>${l10n.t('Index')}</th><th>${l10n.t('Choice')}</th><th></th></tr></thead><tbody id="blings"></tbody></table>
<p><button id="addBling">${l10n.t('Add bling')}</button></p>
<h2>${l10n.t('File')}</h2><div class="grid" id="file"></div>
<div id="notice" hidden></div>`,
  });

export class CahEditorProvider implements vscode.CustomEditorProvider<CahDocument> {
  private readonly changes = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<CahDocument>
  >();
  public readonly onDidChangeCustomDocument = this.changes.event;
  private readonly parses: ReturnType<typeof createParseCache>;
  private system?: Promise<HeroSystem | undefined>;

  public constructor(private readonly services: CahServices) {
    this.parses = createParseCache(services.documents);
  }

  public static register(services: CahServices): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(
      CAH_VIEW_TYPE,
      new CahEditorProvider(services),
      { supportsMultipleEditorsPerDocument: true },
    );
  }

  public async openCustomDocument(
    uri: vscode.Uri,
    context: vscode.CustomDocumentOpenContext,
  ): Promise<CahDocument> {
    const original = parseCah(await readSnapshotSource(uri, context.backupId));
    const document = createSnapshotDocument(
      uri,
      cloneCahRecord(original.record),
      await isReadOnlyFile(uri),
    );

    return Object.assign(document, { original });
  }

  private change(
    document: CahDocument,
    label: string,
    mutate: (record: CahRecord) => void,
  ): void {
    if (document.isReadOnly) {
      throw new Error(vscode.l10n.t('This hero file is read-only'));
    }

    const after = cloneCahRecord(document.snapshot);

    mutate(after);
    recordSnapshotEdit(this.changes, document, label, after);
    redrawSnapshotViews(document);
  }

  private loadSystem(): Promise<HeroSystem | undefined> {
    this.system ??= this.readSystem().then((system) => {
      if (!system) {
        this.system = undefined;
      }
      return system;
    });
    return this.system;
  }

  private readSystem(): Promise<HeroSystem | undefined> {
    const { locator, documents } = this.services;

    return readInstalledHeroSystem(locator, documents);
  }

  private async readFields(namespace: string, name: string) {
    const [definition] = this.services.index.findDefinitions(namespace, name);
    const parsed = definition && (await this.parses.get(definition.uri));

    return parsed && readBlockAtLine(parsed, definition.line)?.fields;
  }

  private async buildView(document: CahDocument): Promise<Omit<HeroView, "kind">> {
    const { index, gameLanguage } = this.services;
    const record = document.snapshot;

    this.parses.clear();

    await index.whenReady().catch(() => undefined);
    await gameLanguage.ensure().catch(() => undefined);

    const system = await this.loadSystem().catch(() => undefined);
    const text = (label?: string) => label && index.findString(label)?.text;
    const orders = new Map<string, number | undefined>();

    for (const upgrade of system?.blings.flatMap((b) => b.upgrade ?? []) ??
      []) {
      const value = (await this.readFields("Upgrade", upgrade))?.get(
        "grouporder",
      )?.[0]?.[0];

      orders.set(upgrade.toLowerCase(), value ? Number(value) : undefined);
    }

    const groupOrder = (upgrade: string) => orders.get(upgrade.toLowerCase());
    const chosenClass = system?.classes[record.classIndex];
    const chosenSubclass = chosenClass?.subclasses[record.subclassIndex];
    const blings: HeroView["blings"] = [];

    for (const [at, bling] of record.blings.entries()) {
      const binder = system?.binders.find(
        (entry) => entry.group?.toLowerCase() === bling.group.toLowerCase(),
      );
      const upgrade = system
        ? listBlingOptions(system, chosenSubclass, bling.group, groupOrder)[
            bling.index
          ]
        : undefined;
      const tag = system?.blings.find(
        (entry) => entry.upgrade?.toLowerCase() === upgrade?.toLowerCase(),
      )?.nameTag;

      blings.push({
        at,
        group: bling.group,
        index: bling.index,
        binder: text(binder?.labelTag) ?? undefined,
        kind: binder ? (binder.isAttribute ? "attribute" : "appearance") : "",
        upgrade,
        label: text(tag),
      });
    }

    const powers: HeroView["powers"] = [];

    for (const [slot, power] of record.powers.entries()) {
      const fields = power.button
        ? await this.readFields("CommandButton", power.button)
        : undefined;
      const specialPower = fields?.get("specialpower")?.[0]?.[0];

      powers.push({
        slot,
        button: power.button,
        level: power.level,
        commandSlot: power.slot,
        label: text(fields?.get("textlabel")?.[0]?.[0]),
        specialPower,
        specialPowerKnown: specialPower
          ? index.findDefinitions("SpecialPower", specialPower).length > 0
          : undefined,
        buttonKnown: power.button ? fields !== undefined : undefined,
      });
    }

    const crc = computeCahCrc(record);

    return {
      readOnly: document.isReadOnly,
      hasSystem: system !== undefined,
      name: record.name,
      id: record.id,
      isSystem: record.isSystem,
      version: record.version,
      objectId: record.objectId,
      classIndex: record.classIndex,
      subclassIndex: record.subclassIndex,
      classes:
        system?.classes.map((entry, at) => ({
          index: at,
          label: text(entry.nameTag) ?? entry.upgrade ?? vscode.l10n.t('Class {0}', at),
        })) ?? [],
      subclasses:
        chosenClass?.subclasses.map((entry, at) => ({
          index: at,
          label: text(entry.nameTag) ?? entry.upgrade ?? vscode.l10n.t('Subclass {0}', at),
        })) ?? [],
      colors: record.colors.map((packed) => ({
        hex: toHex(packed),
        alpha: packed >>> 24,
      })),
      points: chosenSubclass
        ? {
            total: chosenSubclass.points,
            spent: countSpentPoints(
              system!,
              chosenSubclass,
              record.blings,
              groupOrder,
            ),
          }
        : undefined,
      powers,
      blings,
      file: {
        storedCrc: record.storedCrc,
        document: document.original.crcMatches,
        crc,
        trailing: document.original.trailing,
      },
    };
  }

  public resolveCustomEditor(
    document: CahDocument,
    panel: vscode.WebviewPanel,
  ): void {
    const { extensionUri } = this.services;

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [getPageBundleFolder(extensionUri)],
    };
    panel.webview.html = renderHtml(panel.webview, extensionUri);

    let isDisposed = false;

    panel.onDidDispose(() => {
      isDisposed = true;
    });

    const send = async () => {
      const hero: HeroView = {
        kind: "hero",
        ...(await this.buildView(document)),
      };

      if (!isDisposed) {
        await panel.webview.postMessage(hero);
      }
    };

    panel.webview.onDidReceiveMessage(async (message: PageMessage) => {
      let failed = false;

      try {
        this.handle(document, message);
      } catch (error) {
        const notice: CahNotice = {
          kind: "notice",
          message: describeError(error),
        };

        failed = true;
        if (!isDisposed) {
          await panel.webview.postMessage(notice);
        }
      }
      if (failed || message.kind === "ready") {
        await send();
      }
    });

    const languageChange = this.services.gameLanguage.onDidChange(
      () => void send(),
    );

    panel.onDidDispose(() => languageChange.dispose());
    addSnapshotView(document, panel, send);
  }

  private handle(document: CahDocument, message: PageMessage): void {
    const at = message.index ?? -1;
    const value = message.value ?? "";

    switch (message.kind) {
      case "ready":
        return;
      case "setName": {
        const name = value;

        if (name === document.snapshot.name) {
          return;
        }
        return this.change(document, vscode.l10n.t('Rename hero'), (record) => {
          record.name = name;
        });
      }
      case "setId": {
        const id = checkName(value.trim(), vscode.l10n.t('The id'));

        if (/[^A-Za-z0-9]/.test(id)) {
          throw new Error(vscode.l10n.t('The id may hold letters and digits only'));
        }
        return this.change(document, vscode.l10n.t('Change id'), (record) => {
          record.id = id;
        });
      }
      case "setClass": {
        const classIndex = parseWholeNumber(value, vscode.l10n.t('The class'));

        return this.change(document, vscode.l10n.t('Change class'), (record) => {
          record.classIndex = classIndex;
          record.subclassIndex = 0;
        });
      }
      case "setSubclass": {
        const subclassIndex = parseWholeNumber(value, vscode.l10n.t('The subclass'));

        return this.change(document, vscode.l10n.t('Change subclass'), (record) => {
          record.subclassIndex = subclassIndex;
        });
      }
      case "setColor": {
        if (at < 0 || at > 2) {
          throw new Error(vscode.l10n.t('The hero has three colours'));
        }
        return this.change(document, vscode.l10n.t('Change colour'), (record) => {
          record.colors[at] = toPacked(record.colors[at], value);
        });
      }
      case "setPower": {
        if (at < 0 || at >= POWER_SLOTS) {
          throw new Error(vscode.l10n.t('A hero has {0} power slots', POWER_SLOTS));
        }

        const field = message.field;
        const button =
          field === "button" ? checkName(value.trim(), vscode.l10n.t('The button')) : "";
        const number =
          field === "level" || field === "slot"
            ? parseWholeNumber(value, vscode.l10n.t('The power field'))
            : 0;

        if (field !== "button" && field !== "level" && field !== "slot") {
          throw new Error(vscode.l10n.t('Unknown power field'));
        }
        return this.change(document, vscode.l10n.t('Edit power'), (record) => {
          if (field === "button") {
            record.powers[at].button = button;
          } else {
            record.powers[at][field] = number;
          }
        });
      }
      case "clearPower":
        if (at < 0 || at >= POWER_SLOTS) {
          throw new Error(vscode.l10n.t('A hero has {0} power slots', POWER_SLOTS));
        }
        return this.change(document, vscode.l10n.t('Clear power'), (record) => {
          record.powers[at] = { button: "", level: 0, slot: 0 };
        });
      case "addBling": {
        const group = checkName(value.trim(), vscode.l10n.t('The bling group'));

        if (!group) {
          throw new Error(vscode.l10n.t('A bling needs a group name'));
        }
        return this.change(document, vscode.l10n.t('Add bling'), (record) => {
          record.blings.push({ group, index: 0 });
        });
      }
      case "removeBling":
        if (!document.snapshot.blings[at]) {
          throw new Error(vscode.l10n.t('The bling list changed; try again'));
        }
        return this.change(document, vscode.l10n.t('Remove bling'), (record) => {
          record.blings.splice(at, 1);
        });
      case "setBling": {
        if (!document.snapshot.blings[at]) {
          throw new Error(vscode.l10n.t('The bling list changed; try again'));
        }

        const group =
          message.field === "group"
            ? checkName(value.trim(), vscode.l10n.t('The bling group'))
            : "";
        const index =
          message.field === "index" ? parseWholeNumber(value, vscode.l10n.t('The bling index')) : 0;

        if (message.field === "group" && !group) {
          throw new Error(vscode.l10n.t('A bling needs a group name'));
        }
        return this.change(document, vscode.l10n.t('Edit bling'), (record) => {
          if (message.field === "group") {
            record.blings[at].group = group;
          } else {
            record.blings[at].index = index;
          }
        });
      }
    }
  }

  public async saveCustomDocument(document: CahDocument): Promise<void> {
    if (document.isReadOnly) {
      throw new Error(
        vscode.l10n.t('This hero file is read-only (a game install is never written to). Use Save As to keep a copy.'),
      );
    }
    await saveSnapshot(document, CAH_FORMAT);
  }

  public saveCustomDocumentAs(
    document: CahDocument,
    destination: vscode.Uri,
  ): Promise<void> {
    return saveSnapshot(document, CAH_FORMAT, destination);
  }

  public revertCustomDocument(document: CahDocument): Promise<void> {
    return revertSnapshot(document, CAH_FORMAT);
  }

  public backupCustomDocument(
    document: CahDocument,
    context: vscode.CustomDocumentBackupContext,
  ): Promise<vscode.CustomDocumentBackup> {
    return backupSnapshot(document, CAH_FORMAT, context);
  }
}
