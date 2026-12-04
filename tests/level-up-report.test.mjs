import assert from "node:assert/strict";
import test from "node:test";
import { snapshotLevelUp, showLevelUpReport } from "../scripts/level-up-report.mjs";

test("level-up summary reports committed gains across multiple levels", async () => {
  const wizard = { id: "class", name: "Wizard", system: { levels: 5 } };
  const items = new Map([[wizard.id, wizard]]);
  items.map = fn => Array.from(items.values(), fn);
  const actor = {
    items,
    system: { details: { level: 5 }, attributes: { hp: { max: 30 }, prof: 3 }, spells: { spell4: { max: 0 } } }
  };
  const before = snapshotLevelUp(actor, "class");
  const dialogs = [];
  globalThis.foundry = {
    utils: { escapeHTML: value => value.replaceAll("<", "&lt;").replaceAll(">", "&gt;") },
    applications: { api: { DialogV2: { prompt: config => dialogs.push(config) } } }
  };
  const advancement = {
    type: "ScaleValue", name: "Prepared Spells", id: "prepared", item: wizard,
    displayValueForLevel: level => ({ 5: "9", 6: "10", 7: "11", 8: "12" })[level]
  };
  const steps = [6, 7, 8].map(level => ({ type: "forward", flow: { advancement, level } }));
  const manager = { actor, steps };
  await showLevelUpReport(manager, "class", before);
  assert.equal(dialogs.length, 0);

  wizard.system.levels = actor.system.details.level = 8;
  actor.system.attributes.hp.max = 48;
  actor.system.spells.spell4.max = 2;
  items.set("feature", { id: "feature", name: "<New Feature>" });
  await showLevelUpReport(manager, "class", before);
  const [{ content, ok }] = dialogs;
  assert.match(content, /Wizard 5 → 8/);
  assert.match(content, /Maximum HP · 30 → 48/);
  assert.match(content, /Level 4 Spell Slots · 0 → 2/);
  assert.match(content, /Prepared Spells · 9 → 12/);
  assert.match(content, /Added &lt;New Feature&gt;/);
  assert.doesNotMatch(content, /Proficiency Bonus|9 → 10/);
  assert.equal(ok.label, "Close");
});
