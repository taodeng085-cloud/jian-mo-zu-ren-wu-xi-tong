// 建模组任务管理系统 —— 可部署版
// 只用 Node.js 标准库，零 npm 依赖。
// server.js 同时提供前端页面和 JSON API，数据持久化到 data/tasks.json。
// 权限全部在服务端校验，不要只靠前端校验。
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'tasks.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const ADMIN = '山中';
const MEMBERS = ['山中', '邓陶', '卢浩楠', '吴佛平'];
const TYPES = ['销售制图', '安装视频', '别墅建模', '工厂', '跨组协作', '其他（琐碎工作）'];
const PRIORITIES = ['普通', '高', '最高'];

function nowISO() { return new Date().toISOString(); }
function todayCN() {
  return new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

// ---------- 种子数据：当前真实任务，全部待领取 ----------
function seedTasks() {
  const t = (id, title, type, assignee, deadline, priority, description) => ({
    id, title, type, assignee, deadline, priority, description,
    status: 'pending', // pending 待领取 / in_progress 进行中 / submitted 已提交
    createdAt: nowISO(), createdBy: ADMIN,
    claimedAt: null, plannedDate: null,
    submittedAt: null, submitNote: '', submitLink: '',
    durationMs: null,
    updatedAt: nowISO(), updatedBy: ADMIN, updatedWhat: '创建任务',
  });
  return {
    version: 1,
    tasks: [
      t('t-001', '110幕墙拼接商业门（两种执手）安装动画第一版', '安装视频', '邓陶', '2026-12-05', '普通', '110幕墙拼接商业门安装动画制作，第一版交付。'),
      t('t-002', '180幕墙修改镜头增加', '安装视频', '邓陶', '2026-11-30', '普通', '180幕墙修改，镜头增加。'),
      t('t-003', '90折叠门安装动画修改', '安装视频', '邓陶', '2026-11-30', '普通', '90折叠门安装动画修改。'),
      t('t-004', '折叠纱门安装视频', '安装视频', '卢浩楠', '2026-12-04', '普通', '折叠纱门安装视频制作。'),
      t('t-005', '180幕墙视频增加', '安装视频', '卢浩楠', '2026-12-04', '普通', '180幕墙视频增加。'),
      t('t-006', '217铝木提升推拉门安装动画', '安装视频', '吴佛平', '', '普通', '技术修改卡点（刘工环节），交付时间待技术确认。'),
      t('t-007', '别墅建模一套', '别墅建模', '吴佛平', '2026-11-30', '普通', '别墅建模一套。'),
      t('t-008', '159系列2+2安装动画', '安装视频', '吴佛平', '2026-12-01', '最高', '优先级排最高，2026-12-01 启动。'),
      t('t-009', '窗扇安装视频（一）', '安装视频', '吴佛平', '', '普通', '待启动。按手头工作优先级排队。'),
      t('t-010', '窗扇安装视频（二）', '安装视频', '吴佛平', '', '普通', '待启动。按手头工作优先级排队。'),
    ],
  };
}

function loadState() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const s = JSON.parse(raw);
    if (!s || !Array.isArray(s.tasks) || typeof s.version !== 'number') throw new Error('bad data');
    return s;
  } catch (e) {
    const s = seedTasks();
    saveState(s);
    return s;
  }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

let state = loadState();

function isAdmin(actor) { return actor === ADMIN; }
function isMember(actor) { return MEMBERS.includes(actor); }
function findTask(id) { return state.tasks.find((x) => x.id === id); }
function bump(task, actor, what) {
  task.updatedAt = nowISO();
  task.updatedBy = actor;
  task.updatedWhat = what;
  state.version += 1;
}
function formatDuration(ms) {
  if (ms == null || ms < 0) return '';
  if (ms < 60000) return Math.floor(ms / 1000) + '秒';
  const min = Math.floor(ms / 60000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const parts = [];
  if (d) parts.push(d + '天');
  if (h) parts.push(h + '小时');
  parts.push(m + '分钟');
  return parts.join('');
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 200000) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

function publicState() {
  return {
    version: state.version,
    now: nowISO(),
    today: todayCN(),
    members: MEMBERS,
    admin: ADMIN,
    tasks: state.tasks.map((t) => ({ ...t, durationText: formatDuration(t.durationMs) })),
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    // ---- 静态前端 ----
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const file = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(file);
    }
    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true, version: state.version });
    }

    // ---- API：读取状态（轮询用）----
    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(res, 200, publicState());
    }

    // 以下写操作全部要 actor，且在服务端校验权限
    if (req.method === 'POST' && pathname === '/api/tasks') {
      const b = await readBody(req);
      const actor = b.actor;
      if (!isAdmin(actor)) return sendJson(res, 403, { error: '只有管理员可以发布任务' });
      if (!b.title || !String(b.title).trim()) return sendJson(res, 400, { error: '标题必填' });
      if (!TYPES.includes(b.type)) return sendJson(res, 400, { error: '类型必须是：销售制图 / 安装视频 / 别墅建模 / 工厂 / 跨组协作 / 其他（琐碎工作）' });
      if (!MEMBERS.includes(b.assignee) || b.assignee === ADMIN) return sendJson(res, 400, { error: '指派人必须是组员' });
      if (!PRIORITIES.includes(b.priority)) return sendJson(res, 400, { error: '优先级必须是：普通 / 高 / 最高' });
      if (b.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(b.deadline)) return sendJson(res, 400, { error: '截止日期格式应为 YYYY-MM-DD，待定请留空' });
      const task = {
        id: 't-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        title: String(b.title).trim(),
        type: b.type, assignee: b.assignee,
        deadline: b.deadline || '', priority: b.priority,
        description: String(b.description || '').trim(),
        status: 'pending', createdAt: nowISO(), createdBy: actor,
        claimedAt: null, plannedDate: null,
        submittedAt: null, submitNote: '', submitLink: '',
        durationMs: null, updatedAt: nowISO(), updatedBy: actor, updatedWhat: '创建任务',
      };
      state.tasks.unshift(task);
      state.version += 1;
      saveState(state);
      return sendJson(res, 201, { ok: true, version: state.version, task });
    }

    const m = pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(claim|plan|submit))?$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const action = m[2]; // undefined | claim | plan | submit
      const task = findTask(id);
      if (!task) return sendJson(res, 404, { error: '任务不存在' });
      const b = await readBody(req);
      const actor = b.actor;
      if (!isMember(actor)) return sendJson(res, 403, { error: '请先选择身份' });

      // 管理员修改任务
      if (req.method === 'PATCH' && !action) {
        if (!isAdmin(actor)) return sendJson(res, 403, { error: '只有管理员可以修改任务，组员不能改任务格式' });
        const changes = [];
        if (b.title !== undefined && String(b.title).trim() && b.title !== task.title) { task.title = String(b.title).trim(); changes.push('标题'); }
        if (b.type !== undefined && TYPES.includes(b.type) && b.type !== task.type) { task.type = b.type; changes.push('类型'); }
        if (b.assignee !== undefined && MEMBERS.includes(b.assignee) && b.assignee !== ADMIN && b.assignee !== task.assignee) { task.assignee = b.assignee; changes.push('指派人'); }
        if (b.deadline !== undefined && (b.deadline === '' || /^\d{4}-\d{2}-\d{2}$/.test(b.deadline)) && b.deadline !== task.deadline) { task.deadline = b.deadline; changes.push('截止日期'); }
        if (b.priority !== undefined && PRIORITIES.includes(b.priority) && b.priority !== task.priority) { task.priority = b.priority; changes.push('优先级'); }
        if (b.description !== undefined && String(b.description) !== task.description) { task.description = String(b.description); changes.push('说明'); }
        if (!changes.length) return sendJson(res, 400, { error: '没有改动' });
        bump(task, actor, '管理员更新了' + changes.join('、'));
        saveState(state);
        return sendJson(res, 200, { ok: true, version: state.version, task });
      }

      // 组员领取：只能领分给自己的、待领取的任务，服务端打时间戳
      if (req.method === 'POST' && action === 'claim') {
        if (actor !== task.assignee) return sendJson(res, 403, { error: '只能领取分给自己的任务' });
        if (task.status !== 'pending') return sendJson(res, 400, { error: '任务不在待领取状态' });
        task.status = 'in_progress';
        task.claimedAt = nowISO();
        if (b.plannedDate && /^\d{4}-\d{2}-\d{2}$/.test(b.plannedDate)) task.plannedDate = b.plannedDate;
        bump(task, actor, '领取了任务，开始计时');
        saveState(state);
        return sendJson(res, 200, { ok: true, version: state.version, task });
      }

      // 组员填计划完成日期
      if (req.method === 'POST' && action === 'plan') {
        if (actor !== task.assignee) return sendJson(res, 403, { error: '只有被指派人可以填计划日期' });
        if (task.status !== 'in_progress') return sendJson(res, 400, { error: '任务不在进行中状态' });
        if (!b.plannedDate || !/^\d{4}-\d{2}-\d{2}$/.test(b.plannedDate)) return sendJson(res, 400, { error: '计划完成日期格式应为 YYYY-MM-DD' });
        task.plannedDate = b.plannedDate;
        bump(task, actor, '更新了计划完成日期');
        saveState(state);
        return sendJson(res, 200, { ok: true, version: state.version, task });
      }

      // 组员提交：服务端打时间戳并停表算用时
      if (req.method === 'POST' && action === 'submit') {
        if (actor !== task.assignee) return sendJson(res, 403, { error: '只有被指派人可以提交' });
        if (task.status !== 'in_progress') return sendJson(res, 400, { error: '任务不在进行中状态，不能提交' });
        if (!b.submitNote || !String(b.submitNote).trim()) return sendJson(res, 400, { error: '提交资料说明必填' });
        task.status = 'submitted';
        task.submittedAt = nowISO();
        task.submitNote = String(b.submitNote).trim();
        task.submitLink = String(b.submitLink || '').trim();
        task.durationMs = task.claimedAt ? (new Date(task.submittedAt) - new Date(task.claimedAt)) : 0;
        bump(task, actor, '提交了资料，任务终结');
        saveState(state);
        return sendJson(res, 200, { ok: true, version: state.version, task, durationText: formatDuration(task.durationMs) });
      }
    }

    return sendJson(res, 404, { error: '接口不存在' });
  } catch (e) {
    return sendJson(res, 500, { error: e.message || '服务器错误' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`建模组任务系统已启动：http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`数据文件：${DATA_FILE}（版本号 v${state.version}，任务 ${state.tasks.length} 条）`);
});
