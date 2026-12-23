import { expect, test, type Page } from '@playwright/test';

const plan = { id: 5, name: '季风', show: true, sell: true, renew: true, month_price: 2500, reset_price: 500, tags: [], transfer_enable: 100 };
const auth = { token: 'fixture', authData: 'Bearer local', isAdmin: false };

async function session(page: Page) {
  await page.addInitScript((user) => localStorage.setItem('xboard_user_auth', JSON.stringify(user)), auth);
}

async function setup(page: Page, options: { current?: boolean; exhausted?: boolean; gate?: string } = {}) {
  const records: { path: string; body: Record<string, unknown> }[] = [];
  const currentPlan = options.current ? { ...plan, show: false, sell: false } : null;
  let paid = false;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1/', '');
    const body = request.postDataJSON() ?? {};
    records.push({ path, body });
    const ok = (data: unknown) => route.fulfill({ json: { status: 'success', data } });
    switch (path) {
      case 'guest/comm/config': return ok({
        app_name: '星野云', currency_symbol: '$', is_email_verify: 1, is_captcha: options.gate ? 1 : 0,
        captcha_type: options.gate, turnstile_site_key: 'local', recaptcha_site_key: 'local', recaptcha_v3_site_key: 'local',
      });
      case 'passport/auth/register': return ok({ token: auth.token, auth_data: auth.authData, is_admin: false });
      case 'user/getSubscribe': return ok({
        plan: currentPlan, plan_id: currentPlan?.id ?? null, email: 'test@example.test',
        transfer_enable: 100000, u: 0, d: options.exhausted ? 100000 : 0, subscribe_url: 'https://example.test/s',
      });
      case 'user/getStat': return ok([0, 0, 0]);
      case 'user/comm/config': return ok({ currency_symbol: '$' });
      case 'user/plan/fetch':
      case 'guest/plan/fetch': return ok(options.current ? [] : [plan]);
      case 'user/order/preview': return ok({
        base_amount: 2500, member_discount: 250, coupon_discount: 0, balance_amount: 100, surplus_amount: 150,
        total_amount: body.period === 'reset_price' ? 500 : 2000,
      });
      case 'user/order/save': return ok('local-trade');
      case 'user/order/detail': return ok({
        trade_no: 'local-trade', status: paid ? 3 : 0, plan, period: 'month_price', type: 1, total_amount: 2000,
      });
      case 'user/order/getPaymentMethod': return ok([{ id: 3, name: '本地测试', payment: 'Test' }]);
      case 'user/order/check': return ok(paid ? 3 : 0);
      case 'user/order/checkout':
        paid = true;
        return route.fulfill({ json: { type: 0, data: 'test-payment' } });
      case 'user/stat/trafficTrend':
      case 'user/stat/getTrafficLog':
      case 'user/notice/fetch': return ok([]);
      default: return ok(true);
    }
  });
  return records;
}

test('registration uses a fresh Turnstile response after sending the verification email', async ({ page }) => {
  const records = await setup(page, { gate: 'turnstile' });
  await page.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: "let respond; window.turnstile = {render: (host, opts) => {respond=opts.callback; respond('first'); return 'fixture'}, reset: () => respond('second')};",
  }));
  await page.goto('/register');
  await page.locator('#reg-email').fill('test@example.test');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await page.locator('#reg-code').fill('123456');
  await page.locator('#reg-password').fill('LocalFixture42');
  await page.locator('#reg-confirm').fill('LocalFixture42');
  await page.getByRole('button', { name: '完成注册' }).click();
  await expect(page).toHaveURL(/dashboard/);
  expect(records.find((r) => r.path.endsWith('sendEmailVerify'))?.body.turnstile_token).toBe('first');
  expect(records.find((r) => r.path.endsWith('/register'))?.body.turnstile_token).toBe('second');
});

for (const gate of ['recaptcha', 'recaptcha-v3']) {
  test('password reset verifies ' + gate, async ({ page }) => {
    const records = await setup(page, { gate });
    await page.route('https://www.google.com/recaptcha/**', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: "window.grecaptcha = {ready: f=>f(), render: (host,opts)=>{opts.callback('v2');return 0},reset:()=>{},execute:async (key,opts)=>opts.action};",
    }));
    await page.goto('/forgot-password');
    await page.locator('#forgot-email').fill('test@example.test');
    await page.getByRole('button', { name: '获取验证码' }).click();
    await expect.poll(() => records.find((r) => r.path.endsWith('sendEmailVerify'))?.body)
      .toMatchObject(gate === 'recaptcha' ? { recaptcha_data: 'v2' } : { recaptcha_v3_token: 'send_code' });
  });
}

test('purchase uses the server quote and keeps polling the QR checkout to completion', async ({ page }) => {
  await session(page);
  const records = await setup(page);
  await page.goto('/plans');
  await page.getByRole('button', { name: '立即订阅' }).click();
  await expect(page.getByText('$20.00', { exact: true })).toBeVisible();
  await expect(page.getByText('会员折扣')).toBeVisible();
  expect(records.some((r) => r.path.endsWith('/save'))).toBe(false);
  await page.getByRole('button', { name: '提交订单并前往收银台' }).click();
  await expect(page).toHaveURL(/orders\/local-trade/);
  await page.getByRole('button', { name: '立即支付' }).click();
  await expect(page.getByText('订单已完成支付并自动开通订阅权益。').first()).toBeVisible({ timeout: 9000 });
  expect(records.find((r) => r.path.endsWith('/checkout'))?.body.method).toBe(3);
});

for (const reset of [true, false]) {
  test(reset ? 'an exhausted subscriber can buy the matching reset pack' : 'an existing subscriber can renew a delisted plan', async ({ page }) => {
    await session(page);
    const records = await setup(page, { current: true, exhausted: reset });
    await page.goto('/dashboard');
    await page.getByRole('link', { name: reset ? '购买流量重置包' : '续费当前套餐' }).click();
    await page.getByRole('button', { name: '提交订单并前往收银台' }).click();
    await expect(page).toHaveURL(/orders\/local-trade/);
    expect(records.find((r) => r.path.endsWith('/save'))?.body).toMatchObject({ plan_id: 5, period: reset ? 'reset_price' : 'month_price' });
  });
}

test('a failed fetch shows retry instead of a permanent spinner', async ({ page }) => {
  await session(page);
  await setup(page);
  await page.route('**/order/detail*', (route) => route.fulfill({ status: 503, json: { message: 'Unavailable' } }));
  await page.goto('/orders/local-trade');
  await expect(page.getByRole('alert')).toContainText('暂时无法加载');
  await page.unroute('**/order/detail*');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.getByRole('button', { name: '立即支付' })).toBeVisible();
});

test('home page uses the configured site name and currency', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  await expect(page.locator('.landing-brand').first()).toContainText('星野云');
  await expect(page.locator('.landing-plan-price').first()).toContainText('$25.00');
  await expect(page.locator('footer')).toContainText('星野云');
});

test('failed quote and unverified coupon both block checkout without creating an order', async ({ page }) => {
  await session(page);
  const records = await setup(page);
  await page.route('**/order/preview', (route) => route.fulfill({ status: 503, json: { message: 'Unavailable' } }));
  await page.goto('/plans');
  await page.getByRole('button', { name: '立即订阅' }).click();
  const submit = page.getByRole('button', { name: '提交订单并前往收银台' });
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.unroute('**/order/preview');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(submit).toBeEnabled();
  await page.locator('#coupon-input').fill('not-checked');
  await expect(submit).toBeDisabled();
  await page.locator('#coupon-input').clear();
  await expect(submit).toBeEnabled();
  expect(records.some((r) => r.path.endsWith('/save'))).toBe(false);
});
