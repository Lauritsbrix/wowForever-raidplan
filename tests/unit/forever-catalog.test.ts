import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

type Entry = { id: number; name: string };
function catalog() {
  const raw = readFileSync("tests/fixtures/armory/forever-eu-catalog.json", "utf8");
  return JSON.parse(raw) as { classes: (Entry & { specializations: Entry[] })[] };
}

it("preserves all nine Forever classes and 27 unique specialization IDs", () => {
  const { classes } = catalog();
  expect(classes).toHaveLength(9);
  expect(new Set(classes.map(c => c.id)).size).toBe(9);
  for (const c of classes) expect(c.specializations).toHaveLength(3);
  const specs = classes.flatMap(c => c.specializations);
  expect(new Set(specs.map(s => s.id)).size).toBe(27);
});

it("matches the Paladin profile fixture by class and specialization ID", () => {
  const paladin = catalog().classes.find(c => c.id === 2)!;
  const { specialization_groups } = JSON.parse(
    readFileSync("tests/fixtures/armory/paladin-specializations.json", "utf8"),
  );
  for (const group of specialization_groups) {
    for (const tree of group.specializations) {
      expect(paladin.specializations).toContainEqual(tree.specialization);
    }
  }
});
