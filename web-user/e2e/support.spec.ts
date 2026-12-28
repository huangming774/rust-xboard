import { expect, test, type Page } from '@playwright/test';

async function mockService(page: Page) {
  await page.addInitScript(() => localStorage.setItem('xboard_user_auth',
    JSON.stringify({ token: 'fixture', authData: 'Bearer local', isAdmin: false })));
  const calls: Record<string, unknown>[] = [];
  const sessions = [{ id: 'previous', title: '旧会话', model: 'local', last_message_at: 1 }];
  const plan = { id: 5, name: '山岚', show: true, sell: true, renew: true, month_price: 1900, tags: [], transfer_enable: 100 };
  const doc = { id: 12, title: 'Android 导入教程', category: '入门', body: '这是正确的教程正文。', updated_at: 1 };
  const answers: Record<string, unknown>[] = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.split('/api/v1/')[1];
    const ok = (data: unknown) => route.fulfill({ json: { status: 'success', data } });
    switch (path) {
      case 'guest/comm/config': return ok({ app_name: '山岚云', currency_symbol: '$' });
      case 'user/comm/config': return ok({ currency_symbol: '$' });
      case 'user/getSubscribe': return ok({ email: 'a@example.test', plan: null, transfer_enable: 0, u: 0, d: 0 });
      case 'user/getStat': return ok([0, 0, 0]);
      case 'user/knowledge/getCategory': return ok(['入门']);
      case 'user/knowledge/fetch': return ok(url.searchParams.get('id') === '12'
        ? doc : { '入门': [{ ...doc, id: 1, title: '默认文章' }] });
      case 'user/plan/fetch': return ok([plan]);
      case 'user/order/preview': return ok({ base_amount: 1900, total_amount: 1900 });
      case 'user/order/save': calls.push({ unexpected: true }); return ok('unused');
      case 'user/ai/config': return ok({
        enabled: true, model: 'local', daily_token_quota: 10000, daily_request_quota: 20, used_tokens: 0, used_requests: 0,
      });
      case 'user/ai/session/fetch': return ok(sessions);
      case 'user/ai/diagnosis': return ok({
        result: '部分节点心跳延迟', advice: '请先切换到其他线路再测试。', plan: '山岚',
        remaining_bytes: 1024, total_bytes: 4096, visible_nodes: 2, online_nodes: 1,
      });
      case 'user/ai/handoff': return ok({ subject: '连接故障', message: '超时，已切换线路。' });
      case 'user/ai/feedback': {
        const body = req.postDataJSON();
        calls.push(body);
        answers[0].feedback = body;
        return ok(body);
      }
      case 'user/ticket/save': calls.push(req.postDataJSON()); return ok(true);
      case 'user/ai/session/create': {
        const session = { id: 'fresh', title: '当前会话', model: 'local', last_message_at: 2 };
        sessions.unshift(session);
        return ok(session);
      }
      case 'user/ai/message/fetch': return ok(url.searchParams.get('session_id') === 'fresh' ? answers : []);
      case 'user/ai/message/send': {
        const body = req.postDataJSON();
        calls.push(body);
        const mode = body.support.mode;
        const support = {
          mode, device: body.support.device, articles: mode === 'guide' ? [{ id: doc.id, title: doc.title }] : [],
          plans: mode === 'plan' ? [{ id: 5, name: '山岚', price_cents: 1900, period: 'monthly', symbol: '$', traffic_gb: 100 }] : [],
        };
        answers.push({ id: 2, session_id: 'fresh', role: 'assistant', status: 'completed', content: '已找到相关资料。', support });
        const events = [
          { type: 'delta', message_id: 2, content: '已找到相关资料。' },
          { type: 'done', message_id: 2, usage: { prompt_tokens: 12, completion_tokens: 9 }, usage_estimated: false, context_truncated: false, support },
        ];
        return route.fulfill({ contentType: 'text/event-stream', body: events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('') });
      }
      default: return ok([]);
    }
  });
  await page.goto('/ai');
  return calls;
}

test('diagnosis stays local until sent and only confirmed tickets are submitted', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockService(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('故障自检').click();
  await expect(page.getByText('部分节点心跳延迟', { exact: true })).toBeVisible();
  await button('添加到对话').click();
  expect(calls).toHaveLength(0);
  await button('发送问题').click();
  await button('未解决').click();
  expect(calls[0].content).toContain('部分节点心跳延迟');
  await page.getByPlaceholder(/补充原因/).fill('已换线路仍超时');
  await button('提交反馈').click();
  await expect(button('未解决')).toHaveAttribute('aria-pressed', 'true');
  expect(calls[1]).toMatchObject({ message_id: 2, resolved: false, comment: '已换线路仍超时' });
  await button('转人工').click();
  await button('取消').click();
  expect(calls).toHaveLength(2);
  await button('转人工').click();
  await page.getByLabel('工单内容').fill('编辑后的内容');
  await button('确认提交工单').click();
  await expect(page.getByText('工单已创建').first()).toBeVisible();
  expect(calls[2]).toMatchObject({ subject: '连接故障', message: '编辑后的内容', level: 0 });
  expect(calls).toHaveLength(3);
});

test('new thread keeps device guidance and opens the referenced article directly', async ({ page }) => {
  const calls = await mockService(page);
  await expect(page.getByText('旧会话').first()).toBeVisible();
  await page.getByRole('button', { name: '使用引导' }).click();
  await page.getByRole('button', { name: 'Android' }).click();
  await page.getByRole('button', { name: '发送问题' }).click();
  const reference = page.getByRole('link', { name: /Android 导入教程/ });
  await expect(reference).toHaveAttribute('href', /knowledge\?article=12/);
  expect(calls[0]).toMatchObject({ session_id: 'fresh', support: { mode: 'guide', device: 'Android' } });
  await reference.click();
  await expect(page.getByText('这是正确的教程正文。')).toBeVisible();
});

test('mobile preferences are explicit and open a quote without placing an order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockService(page);
  await page.getByRole('button', { name: '套餐推荐' }).click();
  await page.getByLabel('计费周期').selectOption('monthly');
  await page.getByLabel('单次预算').fill('20.50');
  await page.getByLabel('最少流量').fill('80');
  await page.getByLabel('设备数量').fill('2');
  await page.getByRole('button', { name: '发送问题' }).click();
  const link = page.getByRole('link', { name: /山岚.*100 GB/ }).first();
  await expect(link).toContainText('$19.00');
  expect(calls[0]).toMatchObject({ support: { mode: 'plan', devices: 2, budget_cents: 2050, traffic_gb: 80, period: 'monthly' } });
  await link.click();
  await expect(page.getByRole('button', { name: '提交订单并前往收银台' })).toBeVisible();
  expect(calls).toHaveLength(1);
});
