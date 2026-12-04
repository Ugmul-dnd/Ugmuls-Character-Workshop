import assert from "node:assert/strict";
import test from "node:test";
import { configureLevelUpStep, registerLevelUpOptions, trackLevelUpManagers } from "../scripts/level-up.mjs";

function levelUp(type, targetLevel = 3) {
  const classItem = { id: "class", type: "class", system: { levels: 2 }, isOriginalClass: true };
  const actor = { type: "character", isOwner: true, items: new Map([[classItem.id, classItem]]) };
  const advancement = {
    type, item: classItem, value: { 1: "max", 2: "avg" },
    apply: (_level, data, options) => options?.initial ? { 3: "avg" } : data
  };
  const flow = { advancement, level: targetLevel, getAutomaticApplicationValue: async () => false };
  const step = { type: "forward", flow };
  const manager = { actor, step, options: Object.freeze({ automaticApplication: true }) };
  return { manager, flow };
}

test("average HP skips the prompt independently of Fast Forward and retains earlier HP", async () => {
  const { manager, flow } = levelUp("HitPoints");
  configureLevelUpStep(manager, { fastForward: false, averageHP: true });
  assert.deepEqual(await flow.getAutomaticApplicationValue(), { 1: "max", 2: "avg", 3: "avg" });
});

test("roll mode leaves the native prompt open even after a level with average HP", async () => {
  const { manager, flow } = levelUp("HitPoints");
  configureLevelUpStep(manager, { fastForward: true, averageHP: false });
  assert.equal(await flow.getAutomaticApplicationValue(), false);
  assert.equal(flow.advancement.apply(3, {}, { initial: true }), undefined);
  assert.deepEqual(flow.advancement.apply(3, { 3: 7 }), { 3: 7 });
});

test("Fast Forward delegates real choices to Foundry and leaves failed steps open", async () => {
  const { manager, flow } = levelUp("ItemChoice");
  configureLevelUpStep(manager, { fastForward: true, averageHP: true });
  assert.equal(await flow.getAutomaticApplicationValue(), false);
});

test("positive native level changes enable automatic application before Foundry freezes options", async () => {
  const settings = new Map([["levelUpFastForward", true], ["levelUpAverageHP", true]]);
  globalThis.game = { settings: { get: (_module, key) => settings.get(key) } };
  const { manager, flow } = levelUp("HitPoints");
  const managers = { forLevelChange: (_actor, _id, _delta, options) => ({
    ...manager, options: Object.freeze({ automaticApplication: false, ...options })
  }) };
  const preferences = new WeakMap();
  trackLevelUpManagers(managers, preferences);
  const increase = managers.forLevelChange(manager.actor, "class", 1);
  configureLevelUpStep(increase, preferences.get(increase));
  assert.equal(increase.options.automaticApplication, true);
  assert.deepEqual(await flow.getAutomaticApplicationValue(), { 1: "max", 2: "avg", 3: "avg" });
  const scale = { advancement: { type: "ScaleValue" }, getAutomaticApplicationValue: async () => ({}) };
  increase.step = { type: "forward", flow: scale };
  configureLevelUpStep(increase, preferences.get(increase));
  assert.equal(increase.options.automaticApplication, true);
  assert.deepEqual(await scale.getAutomaticApplicationValue(), {});
  increase.step.error = new Error("Native apply failed");
  assert.equal(await scale.getAutomaticApplicationValue(), false);
  assert.equal(preferences.has(managers.forLevelChange(manager.actor, "class", -1)), false);
  assert.equal(preferences.has(managers.forLevelChange(manager.actor, "missing", 1)), false);

  settings.set("levelUpFastForward", false);
  const hpOnly = managers.forLevelChange(manager.actor, "class", 1);
  assert.equal(hpOnly.options.automaticApplication, true);
  const slotIncrease = { ...scale, getAutomaticApplicationValue: async () => ({}) };
  hpOnly.step = { type: "forward", flow: slotIncrease };
  configureLevelUpStep(hpOnly, preferences.get(hpOnly));
  assert.equal(await slotIncrease.getAutomaticApplicationValue(), false);

  settings.set("levelUpAverageHP", false);
  assert.equal(managers.forLevelChange(manager.actor, "class", 1).options.automaticApplication, false);
});

test("Tidy's character overflow menu groups the level-up settings and proficiency review", async () => {
  const hooks = new Map();
  const settings = new Map();
  const subscribe = (name, callback) => hooks.set(name, callback);
  globalThis.Hooks = { on: subscribe, once: subscribe };
  globalThis.game = {
    system: { id: "dnd5e" },
    settings: {
      register: (_module, key, options) => settings.set(key, options.default),
      get: (_module, key) => settings.get(key),
      set: async (_module, key, value) => settings.set(key, value)
    }
  };
  globalThis.foundry = { applications: { api: { ApplicationV2: class {
    render() { return this._renderHTML(); }
  } } } };
  globalThis.document = {
    createTextNode: text => text,
    createElement: () => ({
      dataset: {}, children: [], listeners: {},
      append(...children) { this.children.push(...children); },
      addEventListener(event, callback) { this.listeners[event] = callback; }
    })
  };
  registerLevelUpOptions();
  const populate = hooks.get("getHeaderControlsApplicationV2");
  const actor = { documentName: "Actor", type: "character", isOwner: true };
  const app = { actor, options: { classes: ["tidy5e-sheet", "actor"] } };
  const controls = [];
  populate(app, controls);
  populate(app, controls);
  assert.deepEqual(controls.map(control => control.label), ["Ugmuls Workshop Settings"]);
  const panel = await controls[0].onClick();
  const [options, review] = panel.children;
  assert.equal(review.textContent, "Review Skills & Tools");
  const [, fastForward, average] = options.children;
  assert.equal(fastForward.children[1], "Fast Forward");
  assert.equal(average.children[1], "Take Average HP");
  const [checkbox] = average.children;
  assert.equal(checkbox.checked, true);
  checkbox.checked = false;
  await checkbox.listeners.change();
  assert.equal(settings.get("levelUpAverageHP"), false);
  actor.isOwner = false;
  const readOnly = [];
  populate(app, readOnly);
  assert.deepEqual(readOnly, []);
});
