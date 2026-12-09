'use strict';
/**
 * 生成统一单套线性 SVG 图标资源文件。
 *
 * 数据源唯一：htdocs/luci-static/resources/mt5700d/icons.js 里的 ICONS 表。
 * 导出路径：htdocs/luci-static/resources/mt5700d/icons/<key>.svg。
 *
 * 用法：node scripts/gen-icons.js [--check]
 *   --check 只做校验，不写文件（供 CI / 测试调用）。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const libDir = path.join(root, 'htdocs', 'luci-static', 'resources', 'mt5700d');
const iconsDir = path.join(libDir, 'icons');
const source = path.join(libDir, 'icons.js');
const checkOnly = process.argv.indexOf('--check') >= 0;

function loadIconData() {
	const src = fs.readFileSync(source, 'utf8').replace(/\nreturn AtIconsClass;\s*$/, '\n');
	const sandbox = {
		L: { Class: { extend: function (obj) {
			function Ctor() {}
			Ctor.prototype = obj;
			return Ctor;
		} } },
		window: {},
		console: console
	};
	const wrapped = '(function(){\n' + src + '\nreturn AtIcons;\n})()';
	return vm.runInNewContext(wrapped, sandbox, { filename: source });
}

const data = loadIconData();
const keys = data.keys;
const problems = [];

if (!keys.length) problems.push('图标表为空');

keys.forEach(function (key) {
	if (!data.has(key)) problems.push(key + ': 图标不存在');
	const markup = data.icons[key];
	if (!markup) problems.push(key + ': 图元为空');
	if (!/^(nav|st|op)-/.test(key)) problems.push(key + ': 命名前缀不合规');
	const doc = data.svgDocument(key);
	if (doc.indexOf('<svg xmlns=') !== 0) problems.push(key + ': 根元素异常');
	if (doc.indexOf('viewBox="0 0 24 24"') < 0) problems.push(key + ': viewBox 非 24×24');
	if (doc.indexOf('stroke="currentColor"') < 0) problems.push(key + ': 未使用 currentColor');
	if (doc.indexOf('role="img"') < 0 || doc.indexOf('aria-label=') < 0) {
		problems.push(key + ': 缺少无障碍属性');
	}
	if (/<script|<image|<use\b|href=|url\(\s*['"]?https?:/i.test(doc)) {
		problems.push(key + ': 含外部依赖或脚本');
	}
	if ((doc.match(/</g) || []).length !== (doc.match(/>/g) || []).length) {
		problems.push(key + ': 尖括号不配对');
	}
});

if (problems.length) {
	console.error('图标校验失败（' + problems.length + ' 项）：');
	problems.forEach(function (p) { console.error('  - ' + p); });
	process.exit(1);
}

if (!checkOnly) {
	fs.mkdirSync(iconsDir, { recursive: true });
	keys.forEach(function (key) {
		fs.writeFileSync(path.join(iconsDir, key + '.svg'), data.svgDocument(key), 'utf8');
	});
}

console.log('图标校验通过：' + keys.length + ' 个统一 SVG 资源');
console.log('  前缀分布：nav-* ' + keys.filter(function (k) { return k.indexOf('nav-') === 0; }).length
	+ ' / st-* ' + keys.filter(function (k) { return k.indexOf('st-') === 0; }).length
	+ ' / op-* ' + keys.filter(function (k) { return k.indexOf('op-') === 0; }).length);
console.log(checkOnly ? '  --check：未写文件' : '  已写入 ' + path.relative(root, iconsDir));
