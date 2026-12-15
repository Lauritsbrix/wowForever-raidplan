import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1440", width: 1440, height: 900 },
] as const;

test.describe("Phase 1 auth entry & responsive design checks", () => {
  test("redirects unauthenticated root and protected /guilds to /login", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByRole("heading", { name: /Schedule\./i }),
    ).toBeVisible();

    await page.goto("/guilds");
    await expect(page).toHaveURL(/\/login/);
  });

  test("displays the fixed supported raid catalog on /login", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByText("Barrow Deeps", { exact: true })).toBeVisible();
    await expect(
      page.getByText("10 players · 2 groups", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Hyjal Summit", { exact: true })).toBeVisible();
    await expect(
      page.getByText("20 players · 4 groups", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Onyxia's Lair", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("40 players · 8 groups", { exact: true }),
    ).toBeVisible();
  });

  for (const vp of VIEWPORTS) {
    test(`renders /login without horizontal overflow at ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/login");
      await expect(page.getByText("WoW Forever Raid Manager")).toBeVisible();

      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);
    });

    test(`renders /invite/[token] cleanly without horizontal overflow at ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/invite/sample-verification-token-123456");

      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);
    });
  }
});
