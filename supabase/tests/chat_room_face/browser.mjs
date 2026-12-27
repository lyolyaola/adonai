// Значок и фото группы на стенде lyolyaola/adonai-qa: настоящий вход, выдуманные люди.
import { spawnSync } from 'node:child_process';
const { T, OUT, login, done } = await import(process.env.QA_LIB || '/qa/tests/lib.mjs');
const id = (u) => `00000000-0000-0000-0000-0000000000${u}`;
const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], { encoding: 'utf8', input: `begin; set session_replication_role = replica;
insert into public.chat_rooms(kind, title) select 'all', 'Общий чат' where not exists (select 1 from public.chat_rooms where kind = 'all');
insert into public.chat_rooms(id, kind, title, direct_key, created_by) values (951, 'group', 'Водії', null, '${id('c1')}'), (952, 'group', 'Склад і каса', null, '${id('a1')}'), (953, 'direct', null, 'x${id('a1')}:${id('c1')}', '${id('a1')}');
insert into public.chat_members(room_id, user_id) select r, ('00000000-0000-0000-0000-0000000000' || u)::uuid from (values (951,'a1'),(951,'c1'),(951,'c2'),(952,'a1'),(952,'c1'),(953,'a1'),(953,'c1')) z(r, u); commit;` });
if (r.status) { console.log('БЛОКЕР: ' + r.stderr.slice(0, 600)); process.exit(2); }
const pic = Buffer.from((await (await login('c2', '#/chat')).evaluate(() => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#9ed0f5'; g.fillRect(0, 0, 600, 400); g.fillStyle = '#5a9e4b'; g.fillRect(0, 270, 600, 130); g.fillStyle = '#e5484d'; g.fillRect(170, 150, 170, 120); g.fillStyle = '#fff'; g.fillRect(340, 190, 80, 80); g.fillStyle = '#222'; for (const x of [220, 380]) { g.beginPath(); g.arc(x, 275, 24, 0, 7); g.fill(); } return c.toDataURL('image/jpeg', .9).split(',')[1]; })), 'base64');
const see = (pg, sel) => pg.locator(sel).evaluate((e) => e.querySelector('img') ? 'фото' : e.querySelector('svg') ? 'значок' : 'буква');
const enter = async (pg, room) => { await pg.click(`[data-room="${room}"]`); await pg.waitForFunction((r) => document.querySelector(`[data-room="${r}"].on`) && document.querySelector('#chHav .ch-av'), room); await pg.waitForTimeout(900); };

const a = await login('a1', '#/chat', { viewport: { width: 1280, height: 820 } }); await a.waitForSelector('[data-room="951"]', { timeout: 20000 }); await a.waitForTimeout(1500);
T('по умолчанию у групп простой значок', [await see(a, '[data-room="951"] .ch-av'), await see(a, '[data-room="952"] .ch-av')], ['значок', 'значок']);
await enter(a, 953); T('личная: значок менять нельзя', await a.locator('#chFace').count(), 0);
await enter(a, 952); await a.click('#chFace'); await a.waitForSelector('.ch-faces'); await a.waitForTimeout(500); await a.screenshot({ path: `${OUT}/group-pick.png` });
T('значков на выбор', await a.locator('.ch-faces button svg').count(), 12);
await a.click('[data-f="box"]'); await a.waitForTimeout(1200);
T('выбранный значок стоит в списке и в шапке', await a.evaluate(() => { const s = (q) => document.querySelector(q).querySelector('svg').innerHTML; return s('[data-room="952"] .ch-av') === s('#chHav .ch-av') && s('#chHav .ch-av') !== s('[data-room="951"] .ch-av'); }), true);
await enter(a, 951); await a.click('#chFace'); await a.waitForSelector('[data-fp]'); await a.click('[data-fp]');
const [fc] = await Promise.all([a.waitForEvent('filechooser'), a.click('.att-menu [data-att="file"]')]); await fc.setFiles({ name: 'truck.jpg', mimeType: 'image/jpeg', buffer: pic }); await a.waitForTimeout(1800);
T('фото группы стоит в списке и в шапке', [await see(a, '[data-room="951"] .ch-av'), await see(a, '#chHav .ch-av')], ['фото', 'фото']);
await a.screenshot({ path: `${OUT}/group-chat.png` }); T('ошибок страницы нет', a.errs, []);

const c = await login('c2', '#/chat/951', { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); await c.waitForSelector('#chHav .ch-av', { timeout: 20000 }); await c.waitForTimeout(1500);
T('другой участник видит фото группы, кнопки смены нет', [await see(c, '#chHav .ch-av'), await c.locator('#chFace').count()], ['фото', 0]); T('телефон: ошибок нет', c.errs, []);
await a.click('#chFace'); await a.waitForSelector('[data-fx]'); await a.click('[data-fx]'); await a.waitForTimeout(1200); T('«Убрать» возвращает простой значок', await see(a, '#chHav .ch-av'), 'значок');
await done();
