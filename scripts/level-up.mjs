import { averageHitPointsSelection } from "./advancement-choices.mjs";
import { openProficiencyReview } from "./proficiency-review.mjs";
import { showLevelUpReport, snapshotLevelUp } from "./level-up-report.mjs";

const MODULE_ID = "ugmuls-character-workshop";
const SETTINGS_TITLE = "Ugmuls Workshop Settings";
const OPTIONS = [
  ["levelUpFastForward", "Fast Forward", "Automatically complete advancement steps that Foundry can resolve."],
  ["levelUpAverageHP", "Take Average HP", "Apply average HP automatically. Turn off to use Foundry’s HP roll prompt."]
];
const manualHitPoints = new WeakMap();
const configuredFlows = new WeakSet();

function allowHitPointRoll({ advancement, level }) {
  let manualLevels = manualHitPoints.get(advancement);
  if (!manualLevels) {
    manualLevels = new Set();
    manualHitPoints.set(advancement, manualLevels);
    const apply = advancement.apply;
    advancement.apply = function(level, data, options) {
      // Foundry otherwise carries forward the previous level's average into the roll prompt.
      if (options?.initial && manualLevels.has(level) && !(level === 1 && this.item.isOriginalClass)) return;
      return apply.call(this, level, data, options);
    };
  }
  manualLevels.add(level);
}

export function configureLevelUpStep(manager, { fastForward, averageHP }) {
  const flow = manager.step?.flow;
  if (!flow || configuredFlows.has(flow)) return;

  const { advancement } = flow;
  const hitPoints = advancement.type === "HitPoints";
  if (hitPoints && !averageHP) allowHitPointRoll(flow);

  const original = flow.getAutomaticApplicationValue;
  flow.getAutomaticApplicationValue = async function() {
    if (manager.step?.type !== "forward" || manager.step.error) return false;
    if (hitPoints) return averageHP ? averageHitPointsSelection(this) ?? false : false;
    // D&D5e 6.0.6 can return the first size even for a multiple-size advancement.
    if (!fastForward || (advancement.type === "Size" && advancement.configuration.sizes.size > 1)) return false;
    return original.call(this);
  };
  configuredFlows.add(flow);
}

export function trackLevelUpManagers(Manager, preferences) {
  const original = Manager.forLevelChange;
  Manager.forLevelChange = function(actor, classId, delta, options) {
    if (!(delta > 0) || actor.type !== "character" || !actor.isOwner || actor.items.get(classId)?.type !== "class") {
      return original.call(this, actor, classId, delta, options);
    }
    const fastForward = game.settings.get(MODULE_ID, "levelUpFastForward");
    const averageHP = game.settings.get(MODULE_ID, "levelUpAverageHP");
    // Foundry freezes ApplicationV2 options during construction.
    const manager = original.call(this, actor, classId, delta, { ...options, automaticApplication: fastForward || averageHP });
    preferences.set(manager, { fastForward, averageHP, classId });
    return manager;
  };
}

function renderLevelUpOptions(sheet, html) {
  const actor = sheet.actor;
  const root = html?.[0] ?? html;
  if (actor?.type !== "character" || !actor.isOwner || sheet.isEditable === false
    || !root?.querySelector || root.querySelector("[data-ucw-level-up]")) return;
  // The class section is present in play mode, where the native level selector is hidden.
  const classes = root.querySelector("section.classes");
  if (!classes) return;

  classes.after(createLevelUpOptions(root.ownerDocument));
}

function createLevelUpOptions(document) {
  const options = document.createElement("fieldset");
  options.dataset.ucwLevelUp = "";
  options.className = "ucw-level-up";
  const legend = document.createElement("legend");
  legend.textContent = "Level Up Options";
  options.append(legend);

  for (const [key, name, hint] of OPTIONS) {
    const label = document.createElement("label");
    label.title = hint;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.ucwLevelUpOption = key;
    input.checked = game.settings.get(MODULE_ID, key);
    input.addEventListener("change", async () => {
      input.disabled = true;
      try {
        await game.settings.set(MODULE_ID, key, input.checked);
      } catch (error) {
        input.checked = game.settings.get(MODULE_ID, key);
        ui.notifications.error(error.message);
      } finally {
        input.disabled = false;
      }
    });
    label.append(input, document.createTextNode(name));
    options.append(label);
  }
  return options;
}

function openWorkshopSettings(actor) {
  class WorkshopSettings extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      window: { title: SETTINGS_TITLE },
      position: { width: 380 },
      classes: ["ucw-settings-window"]
    };

    async _renderHTML() {
      const content = document.createElement("div");
      content.className = "ucw-settings-content";
      const review = document.createElement("button");
      review.type = "button";
      review.textContent = "Review Skills & Tools";
      review.addEventListener("click", () => openProficiencyReview(actor));
      content.append(createLevelUpOptions(document), review);
      return content;
    }

    _replaceHTML(html, content) {
      content.replaceChildren(html);
    }
  }

  return new WorkshopSettings().render({ force: true });
}

function addWorkshopSettingsControl(app, controls) {
  const actor = app.actor ?? app.document;
  const classes = app.options?.classes ?? [];
  if (actor?.documentName !== "Actor" || actor.type !== "character" || !actor.isOwner
    || !classes.includes("actor") || controls.some(control => control.action === "ucwWorkshopSettings")) return;

  controls.push({
    action: "ucwWorkshopSettings",
    icon: "fa-solid fa-gear",
    label: SETTINGS_TITLE,
    onClick: () => openWorkshopSettings(actor)
  });
}

export function registerLevelUpOptions() {
  if (game.system.id !== "dnd5e") return;
  for (const [key, name, hint] of OPTIONS) {
    game.settings.register(MODULE_ID, key, {
      name, hint, scope: "client", config: false, type: Boolean, default: true,
      onChange: value => {
        for (const input of document.querySelectorAll(`[data-ucw-level-up-option="${key}"]`)) input.checked = value;
      }
    });
  }
  const preferences = new WeakMap();
  Hooks.once("ready", () => {
    const Manager = globalThis.dnd5e?.applications?.advancement?.AdvancementManager;
    if (Manager) trackLevelUpManagers(Manager, preferences);
  });
  Hooks.on("renderCharacterActorSheet", renderLevelUpOptions);
  Hooks.on("getHeaderControlsApplicationV2", addWorkshopSettingsControl);
  Hooks.on("dnd5e.preAdvancementManagerRender", manager => {
    const options = preferences.get(manager);
    if (options) configureLevelUpStep(manager, options);
  });
  Hooks.on("dnd5e.preAdvancementManagerComplete", manager => {
    const event = preferences.get(manager);
    if (event) event.before = snapshotLevelUp(manager.actor, event.classId);
  });
  Hooks.on("dnd5e.advancementManagerComplete", async manager => {
    const event = preferences.get(manager);
    preferences.delete(manager);
    if (!event?.before) return;
    try {
      await showLevelUpReport(manager, event.classId, event.before);
    } catch (error) {
      console.error("Ugmuls Character Workshop | Could not show level-up summary.", error);
    }
  });
}
