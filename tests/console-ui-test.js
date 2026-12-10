// Copyright (C) 2026 LianXia233
// SPDX-License-Identifier: GPL-3.0-only

'use strict';
/**
 * 现代 OpenWrt 网络控制台 UI 回归测试（防二次元样式与双 UI 残留回退）
 *
 * 覆盖：
 *   1) 已删除的二次元图片、双 UI 文件与旧声明文件不再存在于软件包树；
 *   2) 统一 71 个原创线性 SVG 图标库（scripts/gen-icons.js --check）完整对齐；
 *   3) 全量 htdocs/*.js / *.css 零二次元关键词、零毛玻璃 backdrop-filter、
 *      零紫粉品牌配色（排除 logcat 21 语义类别与 QQ 推送模板），三份 CSS 括号平衡；
 *   4) 运行时 DOM 回归：Mt5700.page / loading / empty / constellationSvg / mimoSvg
 *      在无看板娘、无壁纸、无紫粉霓虹的单套控制台模式下正确渲染；
 *   5) 关键视图契约：sms_center 内置 SVG 徽章、network_status 技术配色与容器、
 *      config-network 移除壁纸开关、样式版本戳已递增、全量 LF 行尾。
 *
 * 运行：node tests/console-ui-test.js
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const libDir = path.join(root, 'htdocs', 'luci-static', 'resources', 'mt5700d');
const viewDir = path.join(root, 'htdocs', 'luci-static', 'resources', 'view', 'mt5700d');

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));

const results = [];
function check(name, ok, detail) {
	results.push({ name: name, ok: !!ok, detail: detail || '' });
	console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok || !detail ? '' : '  ← ' + detail));
}

function walkFiles(dir, exts, out) {
	out = out || [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, ent.name);
		if (ent.isDirectory()) walkFiles(p, exts, out);
		else if (exts.includes(path.extname(ent.name).toLowerCase())) out.push(p);
	}
	return out;
}

/* ---------- 1) 已物理清理的二次元资源与双 UI 残留 ---------- */
[
	'htdocs/luci-static/resources/mt5700d/mascot.png',
	'htdocs/luci-static/resources/mt5700d/bg',
	'htdocs/luci-static/resources/mt5700d/avatar-recv.png',
	'htdocs/luci-static/resources/mt5700d/avatar-sent.png',
	'htdocs/luci-static/resources/mt5700d/uimode.js',
	'htdocs/luci-static/resources/mt5700d/md3.css',
	'htdocs/luci-static/resources/mt5700d/icons/normal',
	'htdocs/luci-static/resources/mt5700d/icons/minimal',
	'scripts/gen-dual-ui-icons.js',
	'root/usr/share/licenses/luci-app-mt5700/ARTWORK-NOTICE.txt'
].forEach((rel) => {
	check('已移除 ' + rel, !exists(rel), '文件或目录仍然存在');
});

/* ---------- 2) 统一 71 图标库校验 ---------- */
{
	const iconCheck = spawnSync(process.execPath, [path.join(root, 'scripts', 'gen-icons.js'), '--check'], {
		cwd: root,
		encoding: 'utf8'
	});
	check('scripts/gen-icons.js --check 通过（71 个统一线性 SVG 与 icons.js 一致）',
		iconCheck.status === 0, (iconCheck.stderr || iconCheck.stdout || '').trim());

	const iconsJs = read('htdocs/luci-static/resources/mt5700d/icons.js');
	check('icons.js 不再依赖 AtUimode 且不保留双套 MINIMAL 定义',
		iconsJs.indexOf('AtUimode') < 0 && iconsJs.indexOf('MINIMAL') < 0);
	check('icons.js 遵循 LuCI L.Class.extend 导出',
		/L\.Class\.extend\(/.test(iconsJs) && /window\.AtIcons/.test(iconsJs));
}

/* ---------- 3) 全量 htdocs 静态风格门禁 ---------- */
{
	const htdocsFiles = walkFiles(path.join(root, 'htdocs'), ['.js', '.css']);
	const forbiddenKw = /backdrop-filter|软萌|Soft Anime|看板娘|三角网格|mascot|AtUimode|uimode|mt-anime-|avatar-recv|avatar-sent|character-pc|character-mobile|triangle-grid|喵|stylePurpleSelect|hero-art|data-ui-mode|md3\.css|wallpaper_enabled|显示全局壁纸/i;
	const forbiddenColors = /#(?:8b5cf6|a78bfa|7c3aed|ec4899|f472b6|c4b5fd|ede9fe|fce7f3|ff9dc9|8b9dff|f1eaff)\b|rgba?\(\s*(?:139\s*,\s*92\s*,\s*246|124\s*,\s*58\s*,\s*237|167\s*,\s*139\s*,\s*250|236\s*,\s*72\s*,\s*153|244\s*,\s*114\s*,\s*182)/i;

	const kwHits = [];
	const colorHits = [];
	const crlfHits = [];

	htdocsFiles.forEach((absPath) => {
		const rel = path.relative(root, absPath).split(path.sep).join('/');
		const src = fs.readFileSync(absPath, 'utf8');
		if (src.indexOf('\r\n') >= 0) crlfHits.push(rel);
		if (rel.endsWith('/config-common.js')) return; /* QQ 推送模板不在本次改动范围内 */

		src.split('\n').forEach((ln, idx) => {
			if (rel.endsWith('/mt5700.css') && /^(\.at-dark\s+)?\.mt5700-logcat-/.test(ln.trim())) return;
			if (forbiddenKw.test(ln)) kwHits.push(rel + ':' + (idx + 1));
			if (forbiddenColors.test(ln)) colorHits.push(rel + ':' + (idx + 1));
		});
	});

	check('htdocs 全量 JS/CSS 无二次元/毛玻璃/双 UI 关键词残留', kwHits.length === 0, kwHits.slice(0, 6).join(', '));
	check('htdocs 全量 JS/CSS 无紫粉品牌色残留（logcat 语义徽章除外）', colorHits.length === 0, colorHits.slice(0, 6).join(', '));
	check('htdocs 全量 JS/CSS 保持 LF 行尾', crlfHits.length === 0, crlfHits.join(', '));

	/* 三份 CSS 括号平衡校验 */
	['mt5700.css', 'at.css', 'global.css'].forEach((cssName) => {
		const css = fs.readFileSync(path.join(libDir, cssName), 'utf8');
		let depth = 0;
		let minDepth = 0;
		for (let i = 0; i < css.length; i++) {
			if (css[i] === '{') depth++;
			else if (css[i] === '}') {
				depth--;
				if (depth < minDepth) minDepth = depth;
			}
		}
		check(cssName + ' 花括号严格平衡', depth === 0 && minDepth === 0, 'depth=' + depth + ' min=' + minDepth);
	});
}

/* ---------- 4) Mt5700 公共组件运行时 DOM 回归 ---------- */
{
	function makeNode(tag) {
		const el = {
			tagName: tag,
			nodeType: 1,
			attrs: {},
			children: [],
			style: {},
			_classes: [],
			textContent: '',
			setAttribute: function (k, v) {
				this.attrs[k] = String(v);
				if (k === 'class') this._classes = String(v).split(/\s+/).filter(Boolean);
			},
			getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
			appendChild: function (c) { this.children.push(c); return c; },
			addEventListener: function () {}
		};
		Object.defineProperty(el, 'className', {
			get: function () { return this._classes.join(' '); },
			set: function (v) { this._classes = String(v).split(/\s+/).filter(Boolean); }
		});
		el.classList = {
			add: function (c) { if (el._classes.indexOf(c) < 0) el._classes.push(c); },
			remove: function (c) { el._classes = el._classes.filter(function (x) { return x !== c; }); },
			contains: function (c) { return el._classes.indexOf(c) >= 0; },
			toggle: function (c, force) {
				if (force === undefined) force = el._classes.indexOf(c) < 0;
				if (force) el.classList.add(c); else el.classList.remove(c);
			}
		};
		el.querySelectorAll = function (sel) {
			const out = [];
			const isCls = sel.startsWith('.');
			const needle = isCls ? sel.slice(1) : sel;
			(function walk(n) {
				(n.children || []).forEach(function (c) {
					if (isCls ? (c._classes && c._classes.indexOf(needle) >= 0) : c.tagName === needle) out.push(c);
					walk(c);
				});
			})(el);
			return out;
		};
		return el;
	}

	const injectedCss = [];
	const docStub = {
		body: makeNode('body'),
		documentElement: makeNode('html'),
		createElement: makeNode,
		createElementNS: function (ns, tag) { return makeNode(tag); },
		createTextNode: function (t) { return { nodeType: 3, textContent: String(t) }; },
		getElementById: function () { return null; }
	};
	const winStub = {
		AtTheme: {
			apply: function () {},
			injectCss: function (url) { injectedCss.push(url); }
		}
	};
	const LStub = {
		Class: {
			extend: function (proto) {
				function C() {}
				Object.assign(C.prototype, proto);
				return C;
			}
		}
	};

	const rawMtJs = read('htdocs/luci-static/resources/mt5700d/mt5700.js');
	const stripped = rawMtJs
		.replace(/^'require [^']+';\s*$/gm, '')
		.replace(/return Mt5700Class;\s*$/, '');
	const sandbox = {
		window: winStub,
		document: docStub,
		L: LStub,
		console: console,
		setTimeout: setTimeout,
		clearTimeout: clearTimeout
	};
	vm.createContext(sandbox);
	vm.runInContext(stripped, sandbox, { filename: 'mt5700.js' });
	const Mt5700 = winStub.Mt5700;

	check('mt5700.js 只注入 mt5700.css 与 global.css（不再注入 md3.css）',
		injectedCss.length === 2
		&& injectedCss[0].indexOf('mt5700.css?v=3.1.0') >= 0
		&& injectedCss[1].indexOf('global.css?v=1.2.0') >= 0,
		injectedCss.join(' | '));
	check('Mt5700 不再导出 mascot 方法', typeof Mt5700.mascot === 'undefined');

	const pg = Mt5700.page('网络状态', '5G 射频遥测', 'network_status', '在线');
	check('Mt5700.page 渲染现代控制台 Hero（含品牌图标徽章与同行标题胶囊，无 hero-art / mascot）',
		pg._hero && pg._body
		&& pg.querySelectorAll('.mt5700-hero-card').length === 1
		&& pg.querySelectorAll('.mt5700-hero-icon').length === 1
		&& pg.querySelectorAll('.mt5700-hero-title-row').length === 1
		&& pg.querySelectorAll('.mt5700-hero-art').length === 0
		&& pg.querySelectorAll('.mt-mascot-img').length === 0);

	const card = Mt5700.card('服务状态', '守护进程状态');
	check('Mt5700.card 渲染清晰标题容器 .mt5700-card-heading',
		card.querySelectorAll('.mt5700-card-heading').length === 1
		&& card.querySelectorAll('.mt5700-card-title').length === 1);

	const ld = Mt5700.loading();
	const ldTexts = ld.querySelectorAll('.mt5700-loading-text').map((n) => n.textContent);
	check('Mt5700.loading 使用简洁技术旋转器与标准文案「正在加载…」',
		ld.querySelectorAll('.mt5700-spinner-svg').length === 1
		&& ldTexts[0] === '正在加载…', ldTexts.join(', '));

	const emp = Mt5700.empty();
	const empTexts = emp.querySelectorAll('.mt5700-empty-text').map((n) => n.textContent);
	check('Mt5700.empty 使用标准文案「暂无数据」', empTexts[0] === '暂无数据', empTexts.join(', '));

	const qam256 = Mt5700.constellationSvg('256QAM');
	const qamCircles = qam256.querySelectorAll('circle');
	check('Mt5700.constellationSvg(256QAM) 渲染 256 星座点 + 3 参考环，无光晕与脉冲类',
		qamCircles.length === 259
		&& qam256.querySelectorAll('defs').length === 0
		&& qam256.querySelectorAll('.mt-anim-pulse').length === 0,
		'circles=' + qamCircles.length);

	const mimo4 = Mt5700.mimoSvg(4);
	check('Mt5700.mimoSvg(4) 渲染 4 条空间流且无 SMIL animateMotion / 霓虹渐变',
		mimo4.querySelectorAll('path').length === 4
		&& mimo4.querySelectorAll('animateMotion').length === 0
		&& mimo4.querySelectorAll('defs').length === 0);
}

/* ---------- 5) 视图与缓存戳契约 ---------- */
{
	const uiJs = read('htdocs/luci-static/resources/mt5700d/ui.js');
	const smsJs = read('htdocs/luci-static/resources/view/mt5700d/sms_center.js');
	const statusJs = read('htdocs/luci-static/resources/view/mt5700d/network_status.js');
	const cfgNetJs = read('htdocs/luci-static/resources/mt5700d/config-network.js');

	const mtCss = read('htdocs/luci-static/resources/mt5700d/mt5700.css');
	const atCss = read('htdocs/luci-static/resources/mt5700d/at.css');
	check('ui.js AT_CSS_VERSION 递增到 2.1.0', /var AT_CSS_VERSION = '2\.1\.0';/.test(uiJs));
	check('mt5700.css 与 at.css 优先继承主题变量（参考 mihomo-manager 令牌体系）',
		mtCss.indexOf('var(--primary, #5e72e4)') >= 0
		&& mtCss.indexOf('var(--surface-color, #ffffff)') >= 0
		&& mtCss.indexOf('var(--dark-link-color, #8fa4ff)') >= 0
		&& atCss.indexOf('var(--primary, #5e72e4)') >= 0);
	check('sms_center.js 改用内置 SVG 徽章且不引用 PNG 头像或 ✦',
		smsJs.indexOf('SMS_ICON_RECV') >= 0
		&& smsJs.indexOf('SMS_ICON_SENT') >= 0
		&& smsJs.indexOf('avatar-recv.png') < 0
		&& smsJs.indexOf('✦') < 0);
	check('network_status.js 使用 mt-status-container 与现代技术色板',
		statusJs.indexOf("'mt-status-container'") >= 0
		&& statusJs.indexOf("rsrq: '#f59e0b'") >= 0
		&& statusJs.indexOf("sparkUp, '#14b8a6'") >= 0);
	check('config-network.js 已移除全局壁纸开关',
		cfgNetJs.indexOf('wallpaper_enabled') < 0 && cfgNetJs.indexOf('显示全局壁纸') < 0);

	/* 视图数量与全部 require mt5700d/mt5700 */
	const views = fs.readdirSync(viewDir).filter((f) => f.endsWith('.js'));
	check('12 个 LuCI 视图均完整存在且无 uimode 依赖',
		views.length === 12
		&& views.every((f) => fs.readFileSync(path.join(viewDir, f), 'utf8').indexOf('mt5700d/uimode') < 0));
}

const failed = results.filter((r) => !r.ok);
console.log('\n' + (failed.length ? 'FAILED ' + failed.length + ' / ' + results.length
	: 'ALL ' + results.length + ' PASSED'));
process.exit(failed.length ? 1 : 0);
