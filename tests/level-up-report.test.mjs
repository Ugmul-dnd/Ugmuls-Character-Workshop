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

for (const [id, previousLevel, nextLevel, unlocks] of [
  ["cleric", 4, 5, [3]], ["druid", 2, 5, [2, 3]], ["paladin", 4, 5, [2]]
]) {
  test(`${id} loads only newly unlocked class tiers before showing the summary`, async () => {
    const progression = id === "paladin" ? "half" : "full";
    const cls = { id, name: id, system: { identifier: id, levels: previousLevel, spellcasting: { progression } } };
    const sources = [1, 2, 3, 4].flatMap(level => ["available", "granted"].map(kind => ({
      uuid: `Compendium.test.spells.Item.${kind}${level}`,
      name: `${kind} ${level}`, type: "spell", system: { identifier: `${kind}-${level}`, level }
    })));
    const granted = sources.filter(item => item.name.startsWith("granted")).map((item, index) => ({
      ...item, id: `owned-${index}`, system: { ...item.system, prepared: 2 }
    }));
    const items = new Map([cls, ...granted].map(item => [item.id, item]));
    items.map = fn => Array.from(items.values(), fn);
    let fetches = 0, dialog;
    globalThis.CONFIG = { Item: {}, DND5E: {
      spellPreparationStates: { prepared: { value: 1 }, always: { value: 2 }, unprepared: { value: 0 } },
      spellcasting: { spell: {
        computeProgression(result, _actor, _cls, casting) {
          result.spell = casting.progression === "half" ? Math.ceil(casting.levels / 2) : casting.levels;
        },
        calculateSlots: level => Object.fromEntries(Array.from({length: Math.ceil(level / 2)}, (_, i) => [i + 1, 2]))
      } }
    } };
    globalThis.foundry = { utils: { escapeHTML: String }, applications: { api: {
      DialogV2: { prompt: config => { dialog = config; } }
    } } };
    globalThis.dnd5e = {
      registry: { spellLists: { forType: (_type, classId) => {
        assert.equal(classId, id);
        return { identifiers: new Set(sources.map(item => item.system.identifier)) };
      } } },
      applications: { CompendiumBrowser: { async fetch(_document, { filters }) {
        fetches++;
        const levels = filters.find(filter => filter.k === "system.level").v;
        assert.equal(levels.length, 1);
        assert.ok(unlocks.includes(levels[0]));
        return sources.filter(item => levels.includes(item.system.level));
      } } }
    };
    globalThis.fromUuid = async uuid => sources.find(item => item.uuid === uuid);
    globalThis.game = { items: { fromCompendium: structuredClone } };
    const actor = {
      isOwner: true, items,
      system: { details: { level: 12 }, spells: { spell1: { max: 4 }, spell2: { max: 3 },
        spell3: { max: 3 }, spell4: { max: 3 } } },
      get itemTypes() { return { spell: Array.from(items.values()).filter(item => item.type === "spell") }; },
      async createEmbeddedDocuments(_type, documents) {
        assert.equal(dialog, undefined, "Loading finishes before the summary renders");
        for (const item of documents) items.set(item.system.identifier, item);
        return documents;
      }
    };
    const before = snapshotLevelUp(actor, id);
    const manager = { actor, steps: [] };
    cls.system.levels = nextLevel;
    await showLevelUpReport(manager, id, before);
    const loaded = actor.itemTypes.spell.filter(item => item.system.prepared === 0);
    assert.deepEqual(loaded.map(item => item.system.level), unlocks);
    assert.ok(loaded.every(item => item.system.sourceItem === `class:${id}`));
    assert.ok(granted.every(item => item.system.prepared === 2));
    for (const level of unlocks) assert.match(dialog.content, new RegExp(`Added Available spells level ${level}`));
    assert.doesNotMatch(dialog.content, /Added available \d/);
    assert.equal(fetches, unlocks.length * 2);
    const unchangedTier = snapshotLevelUp(actor, id);
    cls.system.levels++;
    await showLevelUpReport(manager, id, unchangedTier);
    assert.equal(fetches, unlocks.length * 2);
  });
}
