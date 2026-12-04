import { pickWizardLevelUpSpells, wizardCantripLimit, wizardLevelUpChoices } from "./wizard-level-up.mjs";
import { pickPreparedLevelUpSpells, preparedSpellChoiceCount, preparedSpellLevelUpChoices } from "./prepared-spell-level-up.mjs";
import { preloadClassSpells } from "./pc-spells.js";
import { configuredClassSpellLevel } from "./sheet-compendium-browser.js";

function librarySpellLevel(actor, cls) {
  const id = cls?.identifier ?? cls?.system?.identifier;
  return ["cleric", "druid", "paladin"].includes(id) ? configuredClassSpellLevel(actor, cls) : 0;
}

export function snapshotLevelUp(actor, classId) {
  const { abilities, attributes, details, skills, spells } = actor.system;
  const labels = globalThis.CONFIG?.DND5E;
  const values = new Map([
    ["Maximum HP", attributes?.hp?.max],
    ["Proficiency Bonus", attributes?.prof]
  ]);

  for (const [id, ability] of Object.entries(abilities ?? {})) {
    const label = labels?.abilities?.[id]?.label ?? id;
    values.set(label, ability.value);
    values.set(`${label} Saving Throw Proficiency`, ability.proficient);
  }
  for (const [id, skill] of Object.entries(skills ?? {})) {
    values.set(`${labels?.skills?.[id]?.label ?? id} Proficiency`, skill.value);
  }
  for (const [id, slots] of Object.entries(spells ?? {})) {
    if (/^spell[1-9]$/.test(id)) values.set(`Level ${id.slice(5)} Spell Slots`, slots.max ?? 0);
    else if (id === "pact") {
      values.set("Pact Magic Slots", slots.max ?? 0);
      values.set("Pact Magic Slot Level", slots.level ?? 0);
    }
  }
  const cls = actor.items.get(classId);
  return {
    level: details?.level,
    classLevel: cls?.system.levels,
    className: cls?.name,
    wizardCantrips: wizardCantripLimit(actor, cls),
    librarySpellLevel: librarySpellLevel(actor, cls),
    values,
    items: new Map(actor.items.map(item => [item.id, item.name]))
  };
}

export function levelUpChanges(before, after, steps) {
  const changes = [];
  for (const [label, value] of after.values) {
    const previous = before.values.get(label) ?? 0;
    if (Number.isFinite(value) && value !== previous) changes.push(`${label} · ${previous} → ${value}`);
  }

  const scales = new Map();
  for (const { type, flow } of steps) {
    const advancement = flow?.advancement;
    if (type !== "forward" || advancement?.type !== "ScaleValue") continue;
    const key = `${advancement.item.id}.${advancement.id}`;
    const previous = scales.has(key) ? scales.get(key).previous : advancement.displayValueForLevel(flow.level - 1);
    scales.set(key, { label: advancement.name, previous, current: advancement.displayValueForLevel(flow.level) });
  }
  for (const { label, previous, current } of scales.values()) {
    if (current != null && current !== previous) changes.push(`${label} · ${previous == null ? current : `${previous} → ${current}`}`);
  }

  for (const [id, name] of after.items) {
    if (!before.items.has(id)) changes.push(`Added ${name}`);
  }
  for (const [id, name] of before.items) {
    if (!after.items.has(id)) changes.push(`Removed ${name}`);
  }
  return changes;
}

export async function showLevelUpReport(manager, classId, before) {
  const after = snapshotLevelUp(manager.actor, classId);
  if (!(after.classLevel > before.classLevel)) return;

  const escape = foundry.utils.escapeHTML;
  const changes = levelUpChanges(before, after, manager.steps);
  const cls = manager.actor.items.get(classId);
  for (let level = (before.librarySpellLevel ?? after.librarySpellLevel) + 1; level <= after.librarySpellLevel; level++) {
    try {
      const added = await preloadClassSpells(manager.actor, { cls, minLevel: level, maxLevel: level });
      if (added) changes.push(`Added Available spells level ${level}`);
    } catch (error) {
      changes.push(`Could not add available level ${level} spells. ${error.message}`);
    }
  }
  const preparedChoices = preparedSpellLevelUpChoices(manager.actor, cls, before, manager.steps);
  const choices = preparedChoices.length ? preparedChoices : wizardLevelUpChoices(manager.actor, cls, before, manager.steps);
  const pick = preparedChoices.length ? pickPreparedLevelUpSpells : pickWizardLevelUpSpells;
  const count = choice => preparedChoices.length ? preparedSpellChoiceCount(manager.actor, cls, choice) : choice.allowances.length;
  const spellcastingName = preparedChoices[0]?.subclassCasting?.item.name ?? after.className;
  const summary = `${after.className} ${before.classLevel} → ${after.classLevel}`;
  const level = before.level !== before.classLevel || after.level !== after.classLevel
    ? `<br>${escape(`Character level ${before.level} → ${after.level}`)}` : "";
  const content = `<p><strong>${escape(summary)}</strong>${level}</p>`
    + (changes.length ? `<ul>${changes.map(change => `<li>${escape(change)}</li>`).join("")}</ul>` : "")
    + (choices.length ? `<fieldset class="ucw-level-up-spells"><legend>${escape(spellcastingName)} Spells</legend>
      ${choices.map(({ label }, index) => `<button type="button" data-ucw-spell-choice="${index}">${escape(label)}</button>`).join("")}
      </fieldset>` : "");

  return foundry.applications.api.DialogV2.prompt({
    window: { title: "Level-Up Summary" },
    content,
    ok: { label: "Close", callback: () => true },
    rejectClose: false,
    render: (_event, dialog) => {
      if (!choices.length) return;
      const buttons = Array.from(dialog.element.querySelectorAll("[data-ucw-spell-choice]"));
      const update = (busy = false) => buttons.forEach((button, index) => {
        const choice = choices[index], remaining = count(choice);
        button.textContent = `${choice.label} (${remaining} available)`;
        button.disabled = busy || !remaining;
      });
      buttons.forEach((button, index) => button.addEventListener("click", async () => {
        update(true);
        try {
          await pick(manager.actor, classId, choices[index]);
        } catch (error) {
          ui.notifications.warn(error.message);
        } finally {
          update();
        }
      }));
      update();
    }
  });
}
