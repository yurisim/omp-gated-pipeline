import { expect, test } from "@playwright/test";

test("failed spawn renders a red blocked star", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("tab", { name: "Graph" }).click();

	const revA = page.locator('[data-key="member:RevA"]');
	const star = revA.locator("circle.member-star");
	await expect(star).toHaveAttribute("data-status", "blocked");
	await expect(revA.locator(".star-glyph")).toHaveText("✕");
	await expect(page.locator('[data-key="member:RevB"] circle.member-star')).toHaveAttribute("data-status", "working");

	await star.click();
	const detail = page.locator("#graph-detail");
	await expect(detail.getByRole("heading", { name: "@RevA" })).toBeVisible();
	await expect(detail.getByText("already owned by another session generation", { exact: false })).toBeVisible();
});

test("unassigned workers lane shows done after its members retire", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("tab", { name: "Graph" }).click();

	for (const id of ["W1", "W2"]) {
		await expect(page.locator(`[data-key="member:${id}"] circle.member-star`)).toHaveAttribute("data-retired", "true");
	}
	const lane = page.locator('[data-key="lane:workers"]');
	await expect(lane.locator("circle.lane-star")).toHaveAttribute("data-status", "done");
	await expect(lane.locator(".star-glyph")).toHaveText("✓");
});

test("page loads without console errors", async ({ page }) => {
	const errors: string[] = [];
	page.on("console", message => {
		if (message.type() === "error") errors.push(`Console: ${message.text()}`);
	});
	page.on("pageerror", error => errors.push(`Page: ${error.stack ?? error.message}`));

	await page.goto("/");
	await expect(page.getByRole("heading", { name: "Swarm end-state fixture" })).toBeVisible();
	if (errors.length) throw new Error(errors.join("\n"));
});

test("selected detail panel resizes from its left edge and remembers the width", async ({ page }) => {
	await page.setViewportSize({ width: 1400, height: 900 });
	await page.goto("/");
	await page.getByRole("tab", { name: "Graph" }).click();
	const handle = page.getByRole("separator", { name: "Resize selected detail panel" });
	await expect(handle).toBeVisible();
	const side = page.locator("#graph-side");
	const width = async () => (await side.boundingBox())!.width;
	const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);

	const initial = await width();
	const box = (await handle.boundingBox())!;
	const y = box.y + 40;
	await page.mouse.move(box.x + box.width / 2, y);
	await page.mouse.down();
	await page.mouse.move(box.x - 160, y, { steps: 5 });
	await page.mouse.up();
	const dragged = await width();
	expect(dragged).toBeGreaterThan(initial + 120);

	await handle.focus();
	await page.keyboard.press("ArrowRight");
	near(await width(), dragged - 16);
	await expect(handle).toHaveAttribute("aria-valuenow", String(Math.round(dragged - 16)));

	await page.reload();
	await page.getByRole("tab", { name: "Graph" }).click();
	near(await width(), dragged - 16);

	await handle.dblclick();
	near(await width(), initial);

	await page.setViewportSize({ width: 800, height: 900 });
	await expect(handle).toBeHidden();
});
