// Фото людей в кружочках: «Мой кабинет», чужой кабинет, чат. Запуск только на закрытом стенде lyolyaola/adonai-qa
// (настоящий вход, выдуманные люди): node browser.mjs. QA_BEFORE=1 — только снимки, для старой версии.
import { spawnSync } from 'node:child_process';
const { T, OUT, login, done } = await import(process.env.QA_LIB || '/qa/tests/lib.mjs');
const before = process.env.QA_BEFORE === '1', tag = before ? 'before' : 'after', check = (n, a, b) => { if (!before) T(n, a, b); };
const id = (u) => `00000000-0000-0000-0000-0000000000${u}`;
const sql = (s) => { const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], { input: s, encoding: 'utf8' }); if (r.status) { console.log('БЛОКЕР: ' + r.stderr.slice(0, 600)); process.exit(2); } return r.stdout.trim(); };

// Рисованные «фото»: у владельца и кассира 1 есть, у кассира 2 нет.
const first = await login('c2', '#/chat', { viewport: { width: 1280, height: 820 } });
const draw = (bg, shirt, hair) => first.evaluate(([bg, shirt, hair]) => {
  const c = document.createElement('canvas'); c.width = c.height = 192; const g = c.getContext('2d');
  const dot = (x, y, rx, ry, f) => { g.fillStyle = f; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
  g.fillStyle = bg; g.fillRect(0, 0, 192, 192); dot(96, 200, 72, 62, shirt); dot(96, 84, 50, 56, hair); dot(96, 94, 37, 44, '#f3cda8');
  dot(82, 90, 4, 5, '#333'); dot(110, 90, 4, 5, '#333'); g.strokeStyle = '#a44'; g.lineWidth = 4; g.beginPath(); g.arc(96, 104, 14, .3, 2.84); g.stroke();
  return c.toDataURL('image/jpeg', .82);
}, [bg, shirt, hair]);
const pA = await draw('#bfe3ff', '#d6457a', '#6b3f1d'), pC = await draw('#d9f2d0', '#2f7fd8', '#222');
sql(`begin; set session_replication_role = replica;
insert into public.user_photos(user_id, img) values ('${id('a1')}', '${pA}'), ('${id('c1')}', '${pC}') on conflict (user_id) do update set img = excluded.img;
insert into public.persons(id, full_name) overriding system value values (9001, 'Тест Власник'), (9002, 'Тест Касир 1'), (9003, 'Тест Касир 2') on conflict do nothing;
update public.app_users set person_id = 9001 where user_id = '${id('a1')}'; update public.app_users set person_id = 9002 where user_id = '${id('c1')}'; update public.app_users set person_id = 9003 where user_id = '${id('c2')}';
insert into public.chat_rooms(kind, title) select 'all', 'Общий чат' where not exists (select 1 from public.chat_rooms where kind = 'all');
insert into public.chat_rooms(id, kind, title, direct_key, created_by) values (901, 'group', 'Каса і склад', null, '${id('a1')}'), (902, 'direct', null, '${id('a1')}:${id('c1')}', '${id('a1')}'), (903, 'direct', null, '${id('a1')}:${id('c2')}', '${id('a1')}');
insert into public.chat_members(room_id, user_id) values (901, '${id('a1')}'), (901, '${id('c1')}'), (901, '${id('c2')}'), (902, '${id('a1')}'), (902, '${id('c1')}'), (903, '${id('a1')}'), (903, '${id('c2')}');
insert into public.chat_msgs(id, room_id, author_id, author_name, text, created_at) values
 (9001, 901, '${id('c1')}', 'Тест Касир 1', 'Доброго ранку! Каса відкрита.', now() - interval '9 min'), (9002, 901, '${id('c1')}', 'Тест Касир 1', 'Залишок зійшовся.', now() - interval '8 min'),
 (9003, 901, '${id('c2')}', 'Тест Касир 2', 'У мене теж усе добре.', now() - interval '7 min'), (9004, 901, '${id('a1')}', 'Тест Власник', 'Дякую!', now() - interval '6 min'),
 (9005, 902, '${id('a1')}', 'Тест Власник', 'Привіт!', now() - interval '5 min'), (9006, 903, '${id('c2')}', 'Тест Касир 2', 'Добрий день', now() - interval '4 min');
update public.chat_rooms r set last_msg_id = m.id, last_msg_at = m.created_at from (select distinct on (room_id) * from public.chat_msgs order by room_id, id desc) m where m.room_id = r.id;
select setval(pg_get_serial_sequence('public.chat_msgs', 'id'), 9100); commit;`);
await first.context().close();

const wide = { viewport: { width: 1280, height: 820 } };
// что в кружочке: чьё фото или буквы
const who = (loc) => loc.evaluateAll((els, m) => els.map((e) => { const i = e.querySelector('img'); return i ? (i.src === m.a ? 'фото власника' : i.src === m.c ? 'фото касира 1' : 'чуже') : e.textContent.trim(); }), { a: pA, c: pC });
const open = async (pg, hash, sel) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForSelector(sel, { timeout: 20000 }); await pg.waitForTimeout(1200); };

const a = await login('a1', '#/cabinet', wide); await a.waitForSelector('.cab-hero', { timeout: 20000 }); await a.waitForTimeout(1200);
check('мой кабинет: моё фото', await who(a.locator('.cab-hero .cab-ava')), ['фото власника']);
await a.screenshot({ path: `${OUT}/${tag}-cabinet.png` });
await open(a, '#/cabinet/9002', '.cab-preview-bar');
check('чужой кабинет: фото того человека, не моё', await who(a.locator('.cab-hero .cab-ava')), ['фото касира 1']);
await a.screenshot({ path: `${OUT}/${tag}-cabinet-other.png` });
await open(a, '#/cabinet/9003', '.cab-preview-bar'); await a.waitForFunction(() => /Касир 2/.test(document.querySelector('.cab-hero-name').textContent));
check('чужой кабинет без фото: буквы, не моё фото', await who(a.locator('.cab-hero .cab-ava')), ['ТК']);

await open(a, '#/chat/901', '[data-id="9004"]'); await a.waitForTimeout(1500);
const row = (r) => a.locator(`[data-room="${r}"] .ch-av`), msg = (m) => a.locator(`[data-id="${m}"] .ch-av`);
check('чат, список: личная с кассиром 1 — его фото (последним писала я)', await who(row(902)), ['фото касира 1']);
check('чат, список: личная с кассиром 2 — буква', await who(row(903)), ['Т']);
check('чат, список: группа — значок', await row(901).locator('svg').count(), 1);
check('чат, сообщения: фото у первого из подряд идущих', [await who(msg(9001)), await who(msg(9002)), await who(msg(9003)), await who(msg(9004))], [['фото касира 1'], [], ['Т'], ['фото власника']]);
check('чат, «В сети»: участники', (await who(a.locator('#chPresence .ch-av'))).sort(), ['Т', 'фото власника', 'фото касира 1']);
await a.fill('#chIn', 'Ще одне'); await a.click('[data-a="send"]'); await a.waitForTimeout(1500);
check('чат: второе моё подряд без повтора фото', await who(a.locator('.ch-m').last().locator('.ch-av')), []);
await a.screenshot({ path: `${OUT}/${tag}-chat.png` });
await a.click('[data-room="902"]'); await a.waitForSelector('[data-id="9005"]'); await a.waitForTimeout(600);
check('чат, шапка личной: фото собеседника', await who(a.locator('.ch-head .ch-av')), ['фото касира 1']);
await a.click('#chNew'); await a.waitForSelector('.ch-people .ch-row');
check('новая переписка: у кассира 1 фото', await who(a.locator(`.ch-people [data-p="${id('c1')}"] .ch-av`)), ['фото касира 1']);
check('страница: ошибок нет', a.errs, []);

const m = await login('c1', '#/chat/901', { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); await m.waitForSelector('[data-id="9004"]', { timeout: 20000 }); await m.waitForTimeout(1500);
check('кассир видит фото владельца в группе', await who(m.locator('[data-id="9004"] .ch-av')), ['фото власника']);
check('телефон: вбок не ездит', await m.evaluate(() => { const b = document.querySelector('#chMsgs'); return [document.documentElement.scrollWidth <= innerWidth, b.scrollWidth <= b.clientWidth]; }), [true, true]);
check('телефон: время под своим сообщением в одну строку', await m.locator('[data-id="9001"] .ch-t').evaluate((e) => e.getBoundingClientRect().height < 24), true);
await m.screenshot({ path: `${OUT}/${tag}-chat-phone.png` });
check('телефон: ошибок нет', m.errs, []);
if (before) T('снимки старой версии сделаны', true, true);
await done();
