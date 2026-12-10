import { test, expect, type Page } from "@playwright/test";

async function spinForMeme(page: Page) {
  await page
    .getByRole("button", { name: "Spin the wheel", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Recreate this meme" })
    .click({ timeout: 15000 });
  await expect(
    page.getByRole("heading", { name: "Your turn to be the meme." }),
  ).toBeVisible();
}

async function openBooth(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/booth");
  await spinForMeme(page);
}

test("recreating from the home page leaves the booth scrollable", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Spin the wheel", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Recreate this meme" })
    .click({ timeout: 15000 });
  await expect(page).toHaveURL(/\/booth\?meme=/);
  await expect(
    page.getByRole("heading", { name: "Your turn to be the meme." }),
  ).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 900);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
});

test("capture, retake, private download and reset do not upload a photo", async ({
  page,
}) => {
  const uploads: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/recreations")) uploads.push(request.url());
  });
  await openBooth(page);
  await page.getByRole("button", { name: "Use laptop / USB camera" }).click();
  await expect(
    page.getByText("Camera connected", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Capture · 3 second timer" }).click();
  await expect(
    page.getByRole("heading", { name: "You understood the assignment." }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/desktop-result.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Retake", exact: true }).click();
  await expect(page.getByRole("link", { name: "Download photo" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Capture · 3 second timer" }).click();
  await expect(
    page.getByRole("link", { name: "Download photo" }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download photo" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.jpg$/);
  await page.getByRole("button", { name: "Finish privately" }).click();
  await expect(
    page.getByText("Your photo has not been uploaded or published.", {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next participant" }).click();
  await expect(
    page.getByText("Camera connected · ready for your next turn"),
  ).toBeVisible();
  await spinForMeme(page);
  await expect(
    page.getByRole("button", { name: "Capture · 3 second timer" }),
  ).toBeEnabled();
  await expect(page.getByRole("link", { name: "Download photo" })).toHaveCount(
    0,
  );
  expect(uploads).toEqual([]);
});

test("a participant saves their photo from the booth QR and the link ends with their turn", async ({
  page,
  browser,
}) => {
  await openBooth(page);
  await page.getByRole("button", { name: "Use laptop / USB camera" }).click();
  await page.getByRole("button", { name: "Capture · 3 second timer" }).click();
  await page.getByRole("button", { name: "Send to my phone" }).click();
  const handoff = page.getByRole("region", {
    name: "Send the photo to your phone",
  });
  await expect(
    handoff.getByRole("img", { name: "Scan to open your photo on your phone" }),
  ).toBeVisible();
  const link = (await handoff.locator("span").textContent())!;
  expect(link).toMatch(/\/photo#[0-9a-f]{64}$/);

  const participant = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const phone = await participant.newPage();
  await phone.goto(link);
  const photo = phone.getByRole("img", { name: "Your Spin the Meme photo" });
  await expect(photo).toBeVisible();
  await expect
    .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  const download = phone.waitForEvent("download");
  await phone.getByRole("link", { name: "Save photo" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.jpg$/);

  await page.getByRole("button", { name: "Retake", exact: true }).click();
  await expect(handoff).toHaveCount(0);
  await phone.reload();
  await expect(
    phone.getByText("This photo link has expired", { exact: false }),
  ).toBeVisible();
  await participant.close();
});

test("phone WebRTC stream and binary photo reach the laptop", async ({
  page,
  context,
}) => {
  await openBooth(page);
  const pairingResponse = page.waitForResponse((response) =>
    response.url().endsWith("/api/camera/pairing"),
  );
  await page
    .getByRole("button", { name: "Connect phone camera", exact: true })
    .click();
  const pairing = await (await pairingResponse).json();
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(`/camera#room=${pairing.id}&token=${pairing.phoneToken}`);
  await phone
    .getByRole("button", { name: "Connect camera", exact: true })
    .click();
  await expect(
    phone.getByText("Connected to the booth", { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await expect(
    page.getByText("Camera connected", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Capture · 3 second timer" }).click();
  await expect(
    page.getByRole("link", { name: "Download photo" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retake", exact: true }).click();
  await phone.close();
  await expect(
    page.getByRole("button", { name: "Capture · 3 second timer" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Connect phone camera", exact: true }),
  ).toBeVisible();
});

test("mobile gallery loads thumbnails and downloads the full photo", async ({
  page,
}) => {
  const id = "32a575ae-88c7-4d5d-9ee7-94756707ad83";
  const item = {
    id,
    title: "A fair-day masterpiece",
    created_at: new Date().toISOString(),
    image: "/memes/disaster-girl.webp",
    thumbnail: "/memes/disaster-girl.webp",
    consent: true,
    moderation_status: "approved",
  };
  await page.route("**/api/gallery?page=0", (route) =>
    route.fulfill({ json: { items: [item], hasMore: true, configured: true } }),
  );
  await page.route(`**/api/gallery/${id}`, (route) =>
    route.fulfill({ json: item }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/gallery");
  await expect(
    page.getByRole("heading", { name: "The Meme Wall." }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("link", { name: /A fair-day masterpiece/ }).click();
  await expect(page.getByRole("heading", { name: item.title })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Download photo" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Share photo link" }),
  ).toBeVisible();
  const image = page.getByRole("img", {
    name: /Original meme and participant/,
  });
  expect((await image.boundingBox())!.height).toBeLessThan(400);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/mobile-photo.png",
    fullPage: true,
  });
});

test("phone pairing entry and booth fit narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of ["/", "/booth", "/camera", "/gallery", "/admin"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.goto("/camera");
  await page
    .getByRole("button", { name: "Connect camera", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Scan the pairing code" }),
  ).toBeVisible();
});

test("publication requires opt-in and failed uploads retry the same session", async ({
  page,
}) => {
  await page.route("**/api/config", (route) =>
    route.fulfill({ json: { publishingEnabled: true, iceServers: [] } }),
  );
  const attempts: { id: string; consent: string; type: string }[] = [];
  await page.route("**/api/recreations", async (route) => {
    const headers = route.request().headers();
    attempts.push({
      id: headers["x-session-id"],
      consent: headers["x-publish-consent"],
      type: headers["content-type"],
    });
    await route.fulfill(
      attempts.length === 1
        ? { status: 503, json: { error: "Upload interrupted." } }
        : { status: 201, json: { id: crypto.randomUUID() } },
    );
  });
  await openBooth(page);
  await page.getByRole("button", { name: "Use laptop / USB camera" }).click();
  await page.getByRole("button", { name: "Capture · 3 second timer" }).click();
  const consent = page.getByRole("checkbox");
  await expect(consent).not.toBeChecked();
  expect(attempts).toHaveLength(0);
  await consent.check();
  await page.getByRole("button", { name: "Submit to Meme Wall" }).click();
  await expect(
    page.getByText(/Your submission may have been received/),
  ).toBeVisible();
  await expect(consent).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Retake", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Retry submission" }).click();
  await expect(page.getByText(/Submitted for approval/)).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(attempts[0].consent).toBe("true");
  expect(attempts[0].type).toBe("image/jpeg");
  await expect(
    page.getByRole("img", { name: "Scan to find your photo on the Meme Wall" }),
  ).toBeVisible();
});
