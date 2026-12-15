"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { AppClipDialog } from "@/components/ui/app-clip-dialog";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form-controls";
import { ErrorBanner } from "@/components/ui/states";
import { createGuildAction } from "@/features/guilds/actions";
import {
  COMMON_TIMEZONES,
  GUILD_REGIONS,
  slugifyGuildName,
} from "@/features/guilds/schemas";

export function CreateGuildModal({
  triggerLabel = "Create guild",
}: {
  triggerLabel?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [region, setRegion] = React.useState("eu");
  const [timezone, setTimezone] = React.useState("Europe/Copenhagen");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  function handleNameChange(value: string) {
    setName(value);
    if (!slugEdited) {
      setSlug(slugifyGuildName(value));
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    const result = await createGuildAction({
      name,
      slug,
      region,
      timezone,
    });

    if (!result.ok || !result.data) {
      setError(result.error ?? "Failed to create guild.");
      setPending(false);
      return;
    }

    setOpen(false);
    setPending(false);
    router.push(`/g/${result.data.slug}`);
    router.refresh();
  }

  return (
    <AppClipDialog
      open={open}
      onOpenChange={setOpen}
      eyebrow="New Guild Workspace"
      title="Create your"
      accentWord="guild."
      subtitle="Creates the guild and assigns you as Owner in a single atomic transaction."
      footerMeta="Default timezone: Europe/Copenhagen · Invite links can be created immediately after."
      trigger={
        <Button type="button">
          <Plus className="h-4 w-4" />
          {triggerLabel}
        </Button>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="guild-name">Guild name</Label>
          <Input
            id="guild-name"
            required
            minLength={2}
            maxLength={60}
            placeholder="e.g. Duskwatch"
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="guild-slug">URL slug</Label>
          <Input
            id="guild-slug"
            required
            minLength={3}
            maxLength={48}
            placeholder="duskwatch"
            value={slug}
            onChange={(e) => {
              setSlugEdited(true);
              setSlug(e.target.value.toLowerCase());
            }}
          />
          <p className="text-[11px] text-[#6e6e76]">
            Workspace URL: <span className="font-mono text-[#a1a1aa]">/g/{slug || "your-guild"}</span>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="guild-region">Region</Label>
            <Select
              id="guild-region"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
            >
              {GUILD_REGIONS.map((item) => (
                <option key={item} value={item}>
                  {item.toUpperCase()}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="guild-timezone">Timezone</Label>
            <Select
              id="guild-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {error ? <ErrorBanner title="Could not create guild" message={error} /> : null}

        <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.08] pt-4">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create guild"}
          </Button>
        </div>
      </form>
    </AppClipDialog>
  );
}
