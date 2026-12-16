import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

type Entry = { id: number; name: string };
const read = (file: string) => JSON.parse(
  readFileSync(`tests/fixtures/armory/forever-eu-${file}.json`, "utf8"),
);

it("matches each Forever class and spec to its own media endpoint, allowing shared icons", () => {
  const { classes }: { classes: (Entry & { specializations: Entry[] })[] } = read("catalog");
  const { icons }: { icons: Record<string, { name: string; url: string }> } = read("icons");
  const entries = classes.flatMap(c => [
    { path: `/data/wow/media/playable-class/${c.id}`, name: c.name },
    ...c.specializations.map(s => ({
      path: `/data/wow/media/playable-specialization/${s.id}`, name: s.name,
    })),
  ]);
  expect(Object.keys(icons)).toHaveLength(entries.length);
  for (const { path, name } of entries) {
    expect(icons[path]?.name).toBe(name);
    expect(icons[path]?.url).toMatch(/^https:\/\/render\.worldofwarcraft\.com\/forever-eu\/icons\/56\/\d+\.jpg$/);
  }
});
