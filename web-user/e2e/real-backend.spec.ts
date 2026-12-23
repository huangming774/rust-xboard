import { expect, test, type Page } from '@playwright/test';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@e2e.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'AdminPass123!';
const ADMIN_SECURE_PATH = process.env.E2E_ADMIN_SECURE_PATH ?? 'admin-e2e';

async function loginAdmin(page: Page) {
  await page.goto(`/${ADMIN_SECURE_PATH}/login`);
  await page.locator('#admin-email').fill(ADMIN_EMAIL);
  await page.locator('#admin-password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: '进入管理后台' }).click();
  await expect(page).toHaveURL(new RegExp(`/${ADMIN_SECURE_PATH}/dashboard`));
}

test.describe('Real backend end-to-end flows (xboard-api + PostgreSQL)', () => {
  test('user registers, gets real server quote, places new & renewal orders, and admin confirms payment through secondary confirmation dialog', async ({
    browser,
    baseURL,
  }) => {
    const uniqueEmail = `e2e-real-${Date.now()}-${Math.floor(Math.random() * 10000)}@example.test`;
    const userContext = await browser.newContext({ baseURL, locale: 'zh-CN', reducedMotion: 'reduce' });
    const adminContext = await browser.newContext({ baseURL, locale: 'zh-CN', reducedMotion: 'reduce' });
    const userPage = await userContext.newPage();
    const adminPage = await adminContext.newPage();

    try {
      // 1. Register a brand-new user against real backend (zero API mocking)
      await userPage.goto('/register');
      await userPage.locator('#reg-email').fill(uniqueEmail);
      await userPage.locator('#reg-password').fill('RealE2ePass123!');
      await userPage.locator('#reg-confirm').fill('RealE2ePass123!');
      const [regResp] = await Promise.all([
        userPage.waitForResponse(
          (r) => r.url().includes('/api/v1/passport/auth/register') && r.request().method() === 'POST',
        ),
        userPage.getByRole('button', { name: '完成注册' }).click(),
      ]);
      expect(regResp.status()).toBe(200);
      await expect(userPage).toHaveURL(/\/dashboard/);

      // 2. Fetch real plans and request a real server-side order quote (`POST /order/preview`)
      await userPage.goto('/plans');
      const starterHeading = userPage.getByRole('heading', { name: 'Starter 200G' });
      await expect(starterHeading).toBeVisible();
      const starterCard = starterHeading.locator('xpath=ancestor::div[contains(@class,"flex-col")]').first();

      const [previewResp] = await Promise.all([
        userPage.waitForResponse(
          (r) => r.url().includes('/api/v1/user/order/preview') && r.request().method() === 'POST',
        ),
        starterCard.getByRole('button', { name: '立即订阅' }).click(),
      ]);
      expect(previewResp.status()).toBe(200);
      const previewJson = await previewResp.json();
      expect(previewJson.data.total_amount).toBeGreaterThan(0);

      // Submit real order (`POST /order/save`)
      const [saveResp] = await Promise.all([
        userPage.waitForResponse(
          (r) => r.url().includes('/api/v1/user/order/save') && r.request().method() === 'POST',
        ),
        userPage.getByRole('button', { name: '提交订单并前往收银台' }).click(),
      ]);
      expect(saveResp.status()).toBe(200);
      const saveJson = await saveResp.json();
      const firstTradeNo: string = saveJson.data;
      expect(firstTradeNo).toBeTruthy();
      await expect(userPage).toHaveURL(new RegExp(`/orders/${firstTradeNo}`));

      // 3. Log in to real web-admin and open Orders page
      await loginAdmin(adminPage);
      await adminPage.goto(`/${ADMIN_SECURE_PATH}/orders`);

      const firstOrderRow = adminPage.locator('tr', { hasText: firstTradeNo });
      await expect(firstOrderRow).toBeVisible({ timeout: 15_000 });
      await expect(firstOrderRow).toContainText('待支付');

      // 4. Verify secondary confirmation dialog blocks action on Cancel ("返回")
      let paidCalls = 0;
      adminPage.on('request', (req) => {
        if (req.url().includes('/order/paid') && req.method() === 'POST') {
          paidCalls += 1;
        }
      });

      await firstOrderRow.getByRole('button', { name: '手动确认已支付' }).click();
      await expect(adminPage.getByText('确认已收到款项')).toBeVisible();
      await expect(adminPage.getByText(firstTradeNo).first()).toBeVisible();
      await adminPage.getByRole('button', { name: '返回' }).click();
      await expect(adminPage.getByText('确认已收到款项')).toBeHidden();
      expect(paidCalls).toBe(0);
      await expect(firstOrderRow).toContainText('待支付');

      // 5. Confirm manual payment -> real backend marks paid & provisions subscription
      await firstOrderRow.getByRole('button', { name: '手动确认已支付' }).click();
      await expect(adminPage.getByText('确认已收到款项')).toBeVisible();
      const [paidResp1] = await Promise.all([
        adminPage.waitForResponse(
          (r) => r.url().includes('/order/paid') && r.request().method() === 'POST',
        ),
        adminPage.getByRole('button', { name: '确认操作' }).click(),
      ]);
      expect(paidResp1.status()).toBe(200);
      await expect(firstOrderRow).toContainText('已完成', { timeout: 15_000 });

      // 6. User refreshes subscription, verifies active plan & expiry, then places a REAL renewal order
      const subBeforeResp = await userPage.request.get('/api/v1/user/getSubscribe', {
        headers: {
          Authorization: await userPage.evaluate(
            () => JSON.parse(localStorage.getItem('xboard_user_auth') ?? '{}').authData ?? '',
          ),
        },
      });
      expect(subBeforeResp.status()).toBe(200);
      const subBefore = (await subBeforeResp.json()).data;
      expect(subBefore.plan_id).toBeTruthy();
      expect(subBefore.expired_at).toBeGreaterThan(Math.floor(Date.now() / 1000));

      await userPage.goto('/plans');
      const [renewPreviewResp] = await Promise.all([
        userPage.waitForResponse(
          (r) => r.url().includes('/api/v1/user/order/preview') && r.request().method() === 'POST',
        ),
        userPage.getByRole('button', { name: '续费当前套餐' }).first().click(),
      ]);
      expect(renewPreviewResp.status()).toBe(200);

      const [renewSaveResp] = await Promise.all([
        userPage.waitForResponse(
          (r) => r.url().includes('/api/v1/user/order/save') && r.request().method() === 'POST',
        ),
        userPage.getByRole('button', { name: '提交订单并前往收银台' }).click(),
      ]);
      expect(renewSaveResp.status()).toBe(200);
      const renewTradeNo: string = (await renewSaveResp.json()).data;
      await expect(userPage).toHaveURL(new RegExp(`/orders/${renewTradeNo}`));

      // 7. Admin confirms renewal order through real confirmation dialog
      await adminPage.reload();
      const renewRow = adminPage.locator('tr', { hasText: renewTradeNo });
      await expect(renewRow).toBeVisible({ timeout: 15_000 });
      await expect(renewRow).toContainText('续费');
      await renewRow.getByRole('button', { name: '手动确认已支付' }).click();
      const [paidResp2] = await Promise.all([
        adminPage.waitForResponse(
          (r) => r.url().includes('/order/paid') && r.request().method() === 'POST',
        ),
        adminPage.getByRole('button', { name: '确认操作' }).click(),
      ]);
      expect(paidResp2.status()).toBe(200);
      await expect(renewRow).toContainText('已完成', { timeout: 15_000 });

      // 8. Verify real subscription expiry actually extended forward by >= 27 days
      const subAfterResp = await userPage.request.get('/api/v1/user/getSubscribe', {
        headers: {
          Authorization: await userPage.evaluate(
            () => JSON.parse(localStorage.getItem('xboard_user_auth') ?? '{}').authData ?? '',
          ),
        },
      });
      expect(subAfterResp.status()).toBe(200);
      const subAfter = (await subAfterResp.json()).data;
      expect(subAfter.expired_at - subBefore.expired_at).toBeGreaterThanOrEqual(27 * 86400);

      // 9. Verify real admin insights endpoint loads cleanly
      await adminPage.goto(`/${ADMIN_SECURE_PATH}/insights`);
      await expect(adminPage.getByRole('heading', { name: '运营数据中心' })).toBeVisible();
    } finally {
      await userContext.close();
      await adminContext.close();
    }
  });

  test('admin session survives 403 on public guest config & HTML WAF 403, but logs out on real backend JSON 403', async ({
    page,
  }) => {
    await loginAdmin(page);

    // 1. Simulate a WAF/reverse-proxy 403 on ONLY the public guest config endpoint (`useCurrency` / `ThemeProvider`)
    let guestConfigHits = 0;
    await page.route('**/api/v1/guest/comm/config', async (route) => {
      guestConfigHits += 1;
      await route.fulfill({
        status: 403,
        contentType: 'text/html; charset=utf-8',
        body: '<html><body>WAF 403 Forbidden</body></html>',
      });
    });

    await page.reload();
    await expect.poll(() => guestConfigHits).toBeGreaterThan(0);
    await expect(page).toHaveURL(new RegExp(`/${ADMIN_SECURE_PATH}/dashboard`));
    const storedAfterGuest403 = await page.evaluate(() => localStorage.getItem('xboard_admin_auth'));
    expect(storedAfterGuest403).toBeTruthy();

    // 2. Simulate an HTML WAF 403 on a protected admin endpoint — must still NOT wipe session
    let wafAdminHits = 0;
    await page.route(`**/api/v2/${ADMIN_SECURE_PATH}/stat/getOverride`, async (route) => {
      wafAdminHits += 1;
      await route.fulfill({
        status: 403,
        contentType: 'text/html; charset=utf-8',
        body: '<html><body>Cloudflare Challenge 403</body></html>',
      });
    });

    await page.reload();
    await expect.poll(() => wafAdminHits).toBeGreaterThan(0);
    await expect(page).toHaveURL(new RegExp(`/${ADMIN_SECURE_PATH}/dashboard`));
    const storedAfterWaf403 = await page.evaluate(() => localStorage.getItem('xboard_admin_auth'));
    expect(storedAfterWaf403).toBeTruthy();

    await page.unrouteAll();

    // 3. Corrupt stored admin bearer token so REAL xboard-api returns JSON 403 -> MUST log out & redirect to login
    await page.evaluate(() => {
      const raw = localStorage.getItem('xboard_admin_auth');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      parsed.authData = 'Bearer invalid-revoked-session-token';
      localStorage.setItem('xboard_admin_auth', JSON.stringify(parsed));
    });

    await page.goto(`/${ADMIN_SECURE_PATH}/orders`);
    await expect(page).toHaveURL(new RegExp(`/${ADMIN_SECURE_PATH}/login`), { timeout: 15_000 });
    const storedAfterReal403 = await page.evaluate(() => localStorage.getItem('xboard_admin_auth'));
    expect(storedAfterReal403).toBeNull();
  });
});
