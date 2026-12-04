import { importClassSpells, isMageHand, spellCandidates, spellPickerOptions, spellProfile } from "./pc-spells.js";
import { requestSheetSpellSelection } from "./sheet-compendium-browser.js";

const identifier = item => item?.identifier ?? item?.system?.identifier;
const normalized = name => name?.toLowerCase().replace(/[^a-z0-9]+/g, "");

// Use the earliest eligible allowance for each spell so later tiers remain available.
export function spendSpellAllowances(allowances, spellLevels) {
  const remaining = [...allowances];
  for (const level of [...spellLevels].sort((a, b) => a - b)) {
    const index = remaining.findIndex(max => level <= max);
    if (index < 0) return null;
    remaining.splice(index, 1);
  }
  return remaining;
}

function sameSpell(left, right) {
  return (identifier(left) && identifier(left) === identifier(right))
    || (normalized(left.name) && normalized(left.name) === normalized(right.name));
}

function knownSpell(actor, spell) {
  return (actor.itemTypes?.spell ?? []).some(owned => sameSpell(spell, owned));
}

export async function pickLevelUpSpells(actor, cls, choice, { replace = null, prepare = false, validate = null } = {}) {
  const { allowances, cantrips = false, school = null, listIds = null, subclassCasting = null, mageHand = null } = choice;
  if (!allowances.length) return;
  const profile = spellProfile(actor, cls, subclassCasting);
  if (!profile) throw Error("The class spellcasting is unavailable.");
  const maxLevel = cantrips ? 0 : Math.min(allowances.at(-1), profile.maxLevel);
  if (!cantrips && maxLevel < 1) throw Error("No spell slots are configured for this class.");
  const candidates = (await spellCandidates(actor, cantrips, { cls, maxLevel, school, listIds, subclassCasting }))
    .filter(spell => mageHand === null || isMageHand(spell) === mageHand);
  const allowed = new Map(candidates.map(item => [item.uuid, item]));
  if (!candidates.some(item => !knownSpell(actor, item))) throw Error("No eligible new spells are available in the enabled compendiums.");

  const options = spellPickerOptions({ ...profile, maxLevel }, new Set(allowed.keys()), allowances.length, cantrips);
  if (listIds) options.filters.locked.additional.spelllist = Object.fromEntries(listIds.map(id => [`class:${id}`, 1]));
  if (!cantrips) {
    options.filters.locked.additional.level = { max: maxLevel };
    options.filters.locked.arbitrary = [{ k: "system.level", o: "gte", v: 1 }];
    options.filters.initial.additional = { level: { min: 1 } };
  }
  if (school) options.filters.locked.additional.school = { [school]: 1 };
  if (mageHand === true) options.filters.locked.arbitrary = [{ k: "system.identifier", o: "in", v: ["mage-hand"] }];
  options.selection.min = 1;
  options.window = { title: choice.label };
  const tiers = [...new Set(allowances)].map(max => `${allowances.filter(value => value === max).length} up to level ${max}`);
  options.hint = replace ? `Choose one replacement for ${replace.name}.` : cantrips ? `Choose up to ${allowances.length} class cantrips.`
    : `Choose up to ${allowances.length} spells. Allowances: ${tiers.join(", ")}.`;
  options.prerequisites.validate = entry => {
    const candidate = allowed.get(entry.uuid);
    const known = knownSpell(actor, candidate ?? entry);
    return new Map([[`${profile.id}LevelUp`, {
      valid: Boolean(candidate) && !known,
      label: known ? "Already on this character" : "Available class spell for this choice",
      quiet: true
    }]]);
  };

  class LevelUpSpellSelector extends dnd5e.applications.CompendiumBrowser {
    _onChangeForm(formConfig, event) {
      const input = event.target;
      if (!cantrips && input.name === "additional.level.min") {
        input.value = String(Math.max(1, Math.min(maxLevel, Math.trunc(Number(input.value)) || 1)));
      }
      if (input.name === "selected" && input.checked) {
        const proposed = new Set([...this.selected, input.value]);
        const levels = Array.from(proposed, uuid => allowed.get(uuid)?.system.level ?? Infinity);
        if (!spendSpellAllowances(allowances, levels)) {
          input.checked = false;
          ui.notifications.warn("That spell would exceed the spell allowances for this level-up.");
          return;
        }
      }
      return super._onChangeForm(formConfig, event);
    }
  }
  const selected = await requestSheetSpellSelection(actor, LevelUpSpellSelector, options);
  if (!selected?.size) return;
  let remaining;
  const imported = await importClassSpells(actor, selected, {
    cls, cantrips, maxLevel, school, listIds, subclassCasting, prepare, replace,
    validateSelection(spells) {
      validate?.();
      if (mageHand !== null && spells.some(spell => isMageHand(spell) !== mageHand)) {
        throw Error("A selected cantrip is outside this choice.");
      }
      if (spells.some(spell => knownSpell(actor, spell))) throw Error("A selected spell is already on this character.");
      if (spells.some((spell, index) => spells.slice(0, index).some(other => sameSpell(spell, other)))) {
        throw Error("The selection contains more than one copy of a spell.");
      }
      if (spells.some(spell => school && spell.system.school !== school)) throw Error("A selected spell is outside the subclass school.");
      if (spells.some(spell => cantrips ? spell.system.level !== 0 : spell.system.level < 1)) {
        throw Error("A selected spell has the wrong level.");
      }
      remaining = spendSpellAllowances(allowances, spells.map(spell => spell.system.level));
      if (!remaining) throw Error("The selected spell levels exceed the allowances shown for this level-up.");
    }
  });
  if (imported) choice.allowances = remaining;
  return imported;
}
