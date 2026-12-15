const CLASS_COLOR_MAP: Record<string, string> = {
  warrior: "var(--wow-warrior)",
  paladin: "var(--wow-paladin)",
  hunter: "var(--wow-hunter)",
  rogue: "var(--wow-rogue)",
  priest: "var(--wow-priest)",
  shaman: "var(--wow-shaman)",
  mage: "var(--wow-mage)",
  warlock: "var(--wow-warlock)",
  druid: "var(--wow-druid)",
};

export function getWowClassColor(className: string): string {
  return CLASS_COLOR_MAP[className.trim().toLowerCase()] ?? "#d4d4dc";
}
