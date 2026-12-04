import assert from "node:assert/strict";
import test from "node:test";
import { pickPreparedLevelUpSpells, preparedSpellChoiceCount,
  preparedSpellLevelUpChoices } from "../scripts/prepared-spell-level-up.mjs";

function fixture(level, className = "sorcerer") {
  globalThis.CONFIG = {
    Item: {},
    DND5E: { spellPreparationStates: { prepared: { value: 1 }, always: { value: 2 } } }
  };
  const cls = { id: "class", system: { identifier: className, levels: level,
    spellcasting: { progression: className === "warlock" ? "pact" : "full", preparation: { max: 4 } } } };
  const spell = (id, level, prepared = 1, sourceItem = `class:${className}`) => ({
    id, name: id, type: "spell", system: { identifier: id, level, prepared, sourceItem }
  });
  const original = spell("Shield", 1);
  const cantrip = spell("Light", 0);
  const granted = spell("Subclass Spell", 1, 2);
  const linked = { ...spell("Native Choice", 1), flags: { dnd5e: { advancementOrigin: "class.choice" } } };
  const inherited = { ...spell("Inherited Grant", 1), flags: { dnd5e: { advancementRoot: "feature.grant" } } };
  const cached = { ...spell("Linked Activity", 1), flags: { dnd5e: { cachedFor: ".Item.feature.Activity.cast" } } };
  const feature = {
    ...spell("Feature Spell", 1, 1, "feat:feature"),
    getFlag: (_scope, key) => key === "creatorSpellClass" ? className : undefined
  };
  const foreign = spell("Other Class Spell", 1, 1, "class:cleric");
  const items = new Map([cls, original, cantrip, granted, linked, inherited, cached, feature, foreign]
    .map(item => [item.id, item]));
  const actor = {
    isOwner: true, items, system: { spells: { spell1: { max: 3 }, spell2: { max: 2 }, spell3: { max: 2 },
      pact: { max: 2, level: 2 } } },
    get itemTypes() { return { spell: [...items.values()].filter(item => item.type === "spell") }; }
  };
  return { cls, spell, original, actor };
}

test("Sorcerer additions follow class tiers, with separate swaps and native choice accounting", () => {
  const { actor, cls, spell } = fixture(5);
  const before = { classLevel: 3, items: new Map(actor.items) };
  actor.items.set("native", spell("native", 2));
  const advancement = { type: "ItemChoice", item: cls, value: { added: { 4: { native: "uuid" } } } };
  const [add, swap, cantrips, swapCantrip] = preparedSpellLevelUpChoices(actor, cls, before,
    [{ type: "forward", flow: { advancement, level: 4 } }]);
  assert.deepEqual(add.allowances, [3, 3]);
  assert.deepEqual(cantrips.allowances, [0]);
  assert.equal(preparedSpellChoiceCount(actor, cls, swap), 1);
  assert.equal(preparedSpellChoiceCount(actor, cls, swapCantrip), 1);
  cls.system.levels = 12;
  const [noAdd, stillSwap] = preparedSpellLevelUpChoices(actor, cls, { ...before, classLevel: 11 }, []);
  assert.deepEqual(noAdd.allowances, []);
  assert.equal(preparedSpellChoiceCount(actor, cls, stillSwap), 1);
});

test("Bard earns one spell at levels 2 and 3, and Magical Secrets applies from level 10", () => {
  const { actor, cls } = fixture(3, "bard");
  const before = { classLevel: 1, items: new Map(actor.items) };
  assert.deepEqual(preparedSpellLevelUpChoices(actor, cls, before, [])[0].allowances, [1, 2]);
  cls.system.levels = 10;
  const [earlier, expanded, swap, cantrips, swapCantrip] = preparedSpellLevelUpChoices(actor, cls,
    { ...before, classLevel: 8 }, []);
  assert.deepEqual(earlier.allowances, [5, 5]);
  assert.equal(earlier.listIds, undefined);
  const lists = ["bard", "cleric", "druid", "wizard"];
  assert.deepEqual(expanded.allowances, [5]);
  assert.deepEqual(expanded.listIds, lists);
  assert.deepEqual(swap.swaps.map(entry => entry.listIds), [undefined, lists]);
  assert.deepEqual(cantrips.allowances, [0]);
  assert.ok(swapCantrip.swaps.every(entry => entry.listIds === undefined));
  cls.system.source = { rules: "2014" };
  assert.deepEqual(preparedSpellLevelUpChoices(actor, cls, before, []), []);
});

test("Warlock uses Pact Magic progression and keeps Mystic Arcanum outside normal spell choices", () => {
  const { actor, cls, spell } = fixture(11, "warlock");
  actor.items.set("arcanum", spell("arcanum", 6));
  const before = { classLevel: 9, items: new Map(actor.items) };
  actor.items.set("nativeArcanum", spell("nativeArcanum", 6));
  const advancement = { type: "ItemChoice", item: cls, value: { added: { 11: { nativeArcanum: "uuid" } } } };
  const steps = [{ type: "forward", flow: { advancement, level: 11 } }];
  const [add, swap, cantrips] = preparedSpellLevelUpChoices(actor, cls, before, steps);
  assert.deepEqual(add.allowances, [5]);
  assert.deepEqual(swap.swaps.map(({max}) => max), [5, 5]);
  assert.deepEqual(cantrips.allowances, [0]);
  assert.equal(preparedSpellChoiceCount(actor, cls, swap), 1);
  cls.system.levels = 10;
  assert.deepEqual(preparedSpellLevelUpChoices(actor, cls, before, [])[0].allowances, []);
  cls.system.levels = 5;
  assert.deepEqual(preparedSpellLevelUpChoices(actor, cls, {...before, classLevel: 1}, [])[0].allowances, [1, 2, 2, 3]);
});

function addSubclass({actor, cls}, id) {
  cls.system.spellcasting = { progression: "none" };
  cls.subclass = { id: "subclass", name: id, system: {
    identifier: id, spellcasting: { progression: "third", type: "spell", ability: "int" }, source: { rules: "2024" }
  } };
  actor.items.set(cls.subclass.id, cls.subclass);
  return cls.subclass;
}

test("Eldritch Knight starts casting at Fighter 3 and uses subclass slots across a multiclass level-up", () => {
  const data = fixture(3, "fighter");
  const {actor, cls, spell} = data;
  const subclass = addSubclass(data, "eldritch-knight");
  const before = { classLevel: 2, items: new Map(actor.items) };
  actor.items.set("native", spell("native", 1));
  const advancement = { type: "ItemChoice", item: subclass, value: { added: { 3: { native: "uuid" } } } };
  const [initial, initialSwap, cantrips] = preparedSpellLevelUpChoices(actor, cls, before,
    [{ type: "forward", flow: { advancement, level: 3 } }]);
  assert.deepEqual(initial.allowances, [1, 1]);
  assert.deepEqual(initial.listIds, ["wizard"]);
  assert.deepEqual(initialSwap.swaps, []);
  assert.deepEqual(cantrips.allowances, [0, 0]);
  cls.system.levels = 10;
  const [add, swap, gainCantrip] = preparedSpellLevelUpChoices(actor, cls, {...before, classLevel: 5}, []);
  assert.deepEqual(add.allowances, [2, 2, 2]);
  assert.deepEqual(swap.swaps.map(({max})=>max), [1, 2, 2, 2, 2]);
  assert.deepEqual(gainCantrip.allowances, [0]);
  subclass.system.source.rules = "2014";
  assert.deepEqual(preparedSpellLevelUpChoices(actor, cls, before, []), []);
});

test("Arcane Trickster offers Mage Hand separately and preserves a native grant", async () => {
  const data = fixture(3, "rogue");
  const {actor, cls, spell} = data;
  addSubclass(data, "arcane-trickster");
  const before = { classLevel: 2, items: new Map(actor.items) };
  const cantrip = spell("Mage Hand", 0);
  cantrip.system.identifier = "mage-hand";
  cantrip.uuid = "Compendium.test.spells.Item.mageHand";
  const [, , elective, , mageHand] = preparedSpellLevelUpChoices(actor, cls, before, []);
  assert.equal(elective.mageHand, false);
  assert.deepEqual(mageHand.allowances, [0]);
  let confirm;
  globalThis.Hooks = { on: (_name, fn) => { confirm = fn; }, off: () => {} };
  globalThis.game = { items: { fromCompendium: structuredClone } };
  globalThis.fromUuid = async () => cantrip;
  globalThis.dnd5e = {
    registry: { spellLists: { forType: (_type, id) => {
      assert.equal(id, "wizard");
      return { identifiers: new Set(["mage-hand"]) };
    } } },
    applications: { CompendiumBrowser: class {
      static async fetch() { return [cantrip]; }
      addEventListener(_event, close) { this.close = close; }
      render() { confirm(this, [cantrip.uuid]); this.close(); }
    } }
  };
  actor.createEmbeddedDocuments = async (_type, [created]) => {
    assert.equal(created.system.sourceItem, "class:rogue");
    assert.equal(created.system.prepared, 1);
    actor.items.set(created.id, created);
    return [created];
  };
  await pickPreparedLevelUpSpells(actor, cls.id, mageHand);
  assert.deepEqual(mageHand.allowances, []);
  const grant = actor.items.get(cantrip.id);
  grant.flags.dnd5e = { advancementOrigin: "subclass.grant" };
  assert.equal(preparedSpellLevelUpChoices(actor, cls, before, []).length, 4);
  cls.system.levels = 4;
  const [, , , swap] = preparedSpellLevelUpChoices(actor, cls, { classLevel: 3, items: new Map(actor.items) }, []);
  assert.equal(preparedSpellChoiceCount(actor, cls, swap), 1, "Only the elective cantrip can be swapped");
});

for (const className of ["sorcerer", "bard", "warlock", "fighter", "rogue"]) {
  test(`${className} swap preserves the outgoing spell on cancellation or rejected deletion and spends the choice on success`, async () => {
    const bard = className === "bard";
    const warlock = className === "warlock";
    const subclass = ["fighter","rogue"].includes(className);
    const data = fixture(bard ? 10 : warlock ? 3 : subclass ? 4 : 2, className);
    const { actor, cls, original, spell } = data;
    if (subclass) addSubclass(data, className === "fighter" ? "eldritch-knight" : "arcane-trickster");
    const replacement = { ...spell("Magic Missile", 1), uuid: "Compendium.test.spells.Item.missile" };
    const [, choice] = preparedSpellLevelUpChoices(actor, cls, { classLevel: cls.system.levels - 1, items: new Map(actor.items) }, []);
    let confirm, cancel = true, refuseDelete = true;
    globalThis.Hooks = { on: (_name, fn) => { confirm = fn; }, off: () => {} };
    globalThis.foundry = { utils: { escapeHTML: String }, applications: { api: { DialogV2: {
      wait: async ({ content }) => {
        assert.match(content, /Shield/);
        assert.doesNotMatch(content, /Subclass Spell|Native Choice|Inherited Grant|Linked Activity|Feature Spell|Other Class Spell|Light/);
        return { id: original.id, level: cls.system.levels };
      }
    } } } };
    globalThis.game = { items: { fromCompendium: structuredClone } };
    globalThis.fromUuid = async () => replacement;
    globalThis.dnd5e = {
      registry: { spellLists: { forType: (_type, id) => ({
        identifiers: new Set(id === (bard || subclass ? "wizard" : className) ? [replacement.system.identifier] : [])
      }) } },
      applications: { CompendiumBrowser: class {
        static async fetch(_class, { filters }) {
          assert.ok(filters.find(filter => filter.k === "system.identifier").v.has(replacement.system.identifier));
          return [replacement];
        }
        constructor(options) {
          assert.deepEqual(options.selection, { min: 1, max: 1 });
          assert.equal(options.filters.locked.additional.level.max, bard ? 3 : warlock ? 2 : 1);
          assert.deepEqual(Object.keys(options.filters.locked.additional.spelllist), bard
            ? ["class:bard", "class:cleric", "class:druid", "class:wizard"] : [subclass ? "class:wizard" : `class:${className}`]);
        }
        addEventListener(_event, close) { this.close = close; }
        render() {
          if (!cancel) confirm(this, [replacement.uuid]);
          this.close();
        }
      } }
    };
    actor.createEmbeddedDocuments = async (_type, [data]) => {
      assert.ok(actor.items.has(original.id));
      assert.equal(data.system.prepared, 1);
      assert.equal(data.system.sourceItem, `class:${className}`);
      assert.equal(data.system.method, warlock ? "pact" : "spell");
      actor.items.set(data.id, data);
      return [data];
    };
    actor.deleteEmbeddedDocuments = async (_type, [id]) => {
      if (id === original.id && refuseDelete) throw Error("Deletion rejected");
      actor.items.delete(id);
    };
    await pickPreparedLevelUpSpells(actor, cls.id, choice);
    assert.ok(actor.items.has(original.id));
    assert.equal(preparedSpellChoiceCount(actor, cls, choice), 1);
    cancel = false;
    await assert.rejects(pickPreparedLevelUpSpells(actor, cls.id, choice), /Deletion rejected/);
    assert.ok(actor.items.has(original.id));
    assert.equal(actor.items.has(replacement.id), false);
    assert.equal(preparedSpellChoiceCount(actor, cls, choice), 1);
    refuseDelete = false;
    await pickPreparedLevelUpSpells(actor, cls.id, choice);
    assert.equal(actor.items.has(original.id), false);
    assert.ok(actor.items.has(replacement.id));
    assert.equal(preparedSpellChoiceCount(actor, cls, choice), 0);
  });
}
