import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "laptop-1024", width: 1024, height: 768 },
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "desktop-1920", width: 1920, height: 1080 },
] as const;

test.describe("Responsive design, auth boundaries, keyboard nav & security headers", () => {
  test("redirects unauthenticated root, /guilds, and guild workspace routes to /login", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByRole("heading", { name: /Schedule\./i }),
    ).toBeVisible();

    await page.goto("/guilds");
    await expect(page).toHaveURL(/\/login/);

    await page.goto("/g/non-existent-guild/raids");
    await expect(page).toHaveURL(/\/login/);

    await page.goto("/g/non-existent-guild/consumes");
    await expect(page).toHaveURL(/\/login/);
  });

  test("displays the fixed supported raid catalog without ilvl on /login", async ({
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

    const bodyText = await page.locator("body").innerText();
    expect(bodyText.toLowerCase()).not.toContain("ilvl");
    expect(bodyText.toLowerCase()).not.toContain("item level");
  });

  test("serves production HTTP security headers on page responses", async ({
    request,
  }) => {
    const res = await request.get("/login");
    expect(res.status()).toBe(200);
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["x-frame-options"]).toBe("DENY");
    expect(res.headers()["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(res.headers()["permissions-policy"]).toBeTruthy();
  });

  test("rejects unsigned Discord interaction requests with HTTP 401", async ({
    request,
  }) => {
    const res = await request.post("/api/discord/interactions", {
      data: { type: 1 },
    });
    expect(res.status()).toBe(401);
  });

  test("supports keyboard navigation and renders styled 404 page", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(
      page.getByRole("button", { name: /Sign in/i }),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Phase 1");

    const notFoundRes = await page.goto("/this-route-does-not-exist");
    expect(notFoundRes?.status()).toBe(404);
    await expect(page.getByText(/not found/i).first()).toBeVisible();

    await page.keyboard.press("Tab");
    const activeTag = await page.evaluate(
      () => document.activeElement?.tagName ?? "",
    );
    expect(activeTag).toBe("A");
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
