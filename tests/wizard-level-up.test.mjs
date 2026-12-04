import assert from "node:assert/strict";
import test from "node:test";
import { pickWizardLevelUpSpells, spendSpellAllowances, wizardLevelUpChoices } from "../scripts/wizard-level-up.mjs";

function wizard(level, { savant = true, rules = "2024" } = {}) {
  const cls = { id: "wizard", system: { identifier: "wizard", levels: level, spellcasting: { progression: "full" } } };
  cls.subclass = { id: "sub", system: { source: { rules } } };
  const feature = {
    id: "savant", name: "Conjuration Savant",
    flags: { dnd5e: { advancementOrigin: "sub.grant" } },
    _stats: { compendiumSource: "Compendium.dnd-arcana-unleashed.subclasses.Item.savant" },
    system: { source: { rules } }
  };
  const actor = {
    isOwner: true, items: new Map([[cls.id, cls]]),
    system: { spells: { spell1: { max: 4 }, spell2: { max: 3 }, spell3: { max: 2 } } },
    itemTypes: { feat: savant ? [feature] : [], spell: [] }
  };
  return { actor, cls };
}

test("multi-level Wizard gains preserve each level's allowance and Savant tiers", () => {
  const { actor, cls } = wizard(6);
  const before = { classLevel: 2, wizardCantrips: 3, items: new Map() };
  const [book, school, cantrips] = wizardLevelUpChoices(actor, cls, before, []);
  assert.deepEqual(book.allowances, [2, 2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(school.allowances, [2, 2, 3]);
  assert.equal(school.school, "con");
  assert.deepEqual(cantrips.allowances, [0]);
  assert.equal(spendSpellAllowances(book.allowances, [3, 3, 3, 3, 3]), null);
  assert.deepEqual(spendSpellAllowances(book.allowances, [1, 3]), [2, 2, 2, 3, 3, 3]);
});

test("native Savant awards count against the grant and legacy or inapplicable subclasses have no button", () => {
  const { actor, cls } = wizard(5);
  const before = { classLevel: 4, wizardCantrips: 4, items: new Map([["savant", "Savant"]]) };
  assert.deepEqual(wizardLevelUpChoices(actor, cls, before, [])[1].allowances, [3]);
  actor.itemTypes.spell.push({
    id: "grant", system: { level: 2, school: "con" }, flags: { dnd5e: { advancementOrigin: "savant.native" } }
  });
  assert.deepEqual(wizardLevelUpChoices(actor, cls, before, []).map(choice => choice.label),
    ["Add Wizard Spells", "Add Cantrips"]);
  for (const options of [{ savant: false }, { rules: "2014" }]) {
    const legacy = wizard(5, options);
    assert.equal(wizardLevelUpChoices(legacy.actor, legacy.cls, before, []).length, 2);
  }
});

test("Wizard picker locks class, school and level, and disables copies already on the actor", async () => {
  const { actor, cls } = wizard(5);
  const spells = [
    { uuid: "known", name: "Misty Step", type: "spell", system: { identifier: "misty-step", level: 2, school: "con" } },
    { uuid: "new", name: "Web", type: "spell", system: { identifier: "web", level: 2, school: "con" } }
  ];
  actor.itemTypes.spell.push({ name: "Misty Step", system: { identifier: "another-misty-step", prepared: 2 } });
  actor.createEmbeddedDocuments = async (_type, data) => actor.itemTypes.spell.push(...data);
  let confirm;
  globalThis.Hooks = { on: (_name, fn) => { confirm = fn; }, off: () => {} };
  globalThis.ui = { notifications: { warn: () => {} } };
  globalThis.CONFIG = {
    Item: {},
    DND5E: { spellPreparationStates: { prepared: { value: 1 }, unprepared: { value: 0 }, always: { value: 2 } } }
  };
  globalThis.game = { items: { fromCompendium: structuredClone } };
  globalThis.fromUuid = async uuid => spells.find(spell => spell.uuid === uuid);
  globalThis.dnd5e = {
    registry: { spellLists: { forType: () => ({ identifiers: new Set(["misty-step", "web"]) }) } },
    applications: { CompendiumBrowser: class {
      static async fetch(_document, { filters }) {
        assert.ok(filters.some(filter => filter.k === "system.school" && filter.v.has("con")));
        return spells;
      }
      constructor(options) {
        this.options = options;
        this.selected = new Set();
      }
      addEventListener(_event, close) { this.close = close; }
      _onChangeForm(_form, event) {
        if (event.target.name === "selected") this.selected.add(event.target.value);
      }
      render() {
        const { options } = this;
        assert.deepEqual(options.selection, { min: 1, max: 2 });
        assert.deepEqual(options.filters.locked.additional, {
          spelllist: { "class:wizard": 1 }, school: { con: 1 }, level: { max: 3 }
        });
        assert.deepEqual(options.filters.initial.additional.level, { min: 1 });
        assert.deepEqual(options.filters.locked.arbitrary, [{ k: "system.level", o: "gte", v: 1 }]);
        const minimum = { name: "additional.level.min", value: "2" };
        this._onChangeForm(null, { target: minimum });
        assert.equal(minimum.value, "2");
        minimum.value = "4";
        this._onChangeForm(null, { target: minimum });
        assert.equal(minimum.value, "3");
        assert.equal(options.prerequisites.validate(spells[0]).get("wizardLevelUp").valid, false);
        this._onChangeForm(null, { target: { name: "selected", checked: true, value: "new" } });
        const invalid = { name: "selected", checked: true, value: "unavailable" };
        this._onChangeForm(null, { target: invalid });
        assert.equal(invalid.checked, false);
        confirm(this, this.selected);
        this.close();
      }
    } }
  };
  const choice = { label: "Add Subclass Spells", school: "con", allowances: [2, 3] };
  await pickWizardLevelUpSpells(actor, cls.id, choice);
  assert.deepEqual(choice.allowances, [3]);
  assert.equal(actor.itemTypes.spell.at(-1).system.sourceItem, "class:wizard");
  assert.equal(actor.itemTypes.spell.at(-1).system.prepared, 0);
});
