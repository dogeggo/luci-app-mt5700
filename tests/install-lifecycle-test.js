'use strict';

/* 安装生命周期的源码守卫（纯 Node、无设备依赖）。
 * procd 用 FD 1000 持锁；后台任务继承它会让随后的安装步骤等待取址重试。
 * APK 的 default_postinst 在自定义钩子之前 start，IPK 则在钩子之后 start。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const code = text => text.replace(/^\s*#.*$/gm, '');
const init = code(read('root/etc/init.d/mt5700d'));
const makefile = read('Makefile');
const defaults = code(read('root/etc/uci-defaults/mt5700d'));

const start = init.match(/^start_service\(\) \{\n([\s\S]*?)^\}/m);
assert(start, '必须保留 procd 启动入口');
const background = start[1].match(/\n\t\(\n([\s\S]*?)\n\t\)([^\n]*)/);
assert(background, '耗时初始化必须在独立的后台子进程中运行');
assert(/exec 1000>&-\s+mt5700d_post_start/.test(background[1]), '后台任务必须先关闭继承的 procd 锁描述符');
assert(/<\s*\/dev\/null/.test(background[2]), '后台任务不得继承安装器标准输入');
assert(/>\s*\/dev\/null\s+2>&1/.test(background[2]), '后台任务不得占用安装器输出管道');
assert(/&\s*$/.test(background[2]), '串口/网络初始化不得同步阻塞 start');
assert(!/flock\s+-u/.test(start[1]), '不得解锁父进程仍用于提交服务的共享锁');
assert(!/\bwait\b/.test(start[1]), 'start 不得等待后台网络初始化完成');

const postMatch = makefile.match(/^define Package\/luci-app-mt5700\/postinst\n([\s\S]*?)^endef/m);
assert(postMatch, '必须保留自定义安装钩子');
const post = code(postMatch[1]).replace(/\$\$/g, '$');
assert(/\[ -n "\$\{IPKG_INSTROOT\}" \] \|\| \{/.test(post), '镜像构建不得操作宿主服务');

const apk = post.match(/\tif \[ -f \/lib\/apk\/packages\/luci-app-mt5700\.list \]; then\n([\s\S]*?)\n\tfi/);
assert(apk, '补启动必须限于默认 start 已经执行过的 APK 路径');
assert(/if \[ "\$mt5700d_init_updated" = 1 \] \|\| ! \/etc\/init\.d\/mt5700d running >\/dev\/null 2>&1; then/.test(apk[1]),
	'已运行且没有合并新版 init 时不得再次启停服务');
assert(/\/etc\/init\.d\/mt5700d restart[^\n]*\|\| \/etc\/init\.d\/mt5700d start/.test(apk[1]),
	'新版 init 或默认启动失败时必须保留补启动及失败兜底');
assert(!/\/etc\/init\.d\/mt5700d (?:start|restart)\b/.test(post.replace(apk[0], '')),
	'IPK 必须交给框架随后启动，不得在自定义钩子中抢跑');
assert(!/\/etc\/init\.d\/mt5700d ensure_interfaces\b/.test(post),
	'postinst 不得与后台初始化重复修改网络/防火墙');
assert(/\/etc\/init\.d\/mt5700d ensure_interfaces\b/.test(defaults),
	'安装期接口创建仍须由 uci-defaults 保证');

assert(post.includes('mt5700d_init_updated=0'), '合并标志必须每次安装重新初始化');
assert(/for f in \/etc\/init\.d\/mt5700d \/etc\/uci-defaults\/mt5700d; do/.test(post),
	'只允许合并包脚本，不能覆盖用户的 /etc/config/*.apk-new');
assert(/for suf in \.apk-new \.opkg-new; do/.test(post), '必须保留 APK/IPK 新脚本合并');
for (const source of ['"$f$suf"', '"$f-opkg"']) {
	const merge = post.indexOf('if mv -f ' + source + ' "$f"; then');
	assert(merge >= 0, '必须在脚本合并成功后才标记更新：' + source);
	assert(post.slice(merge).split(/\n\s*fi/)[0].includes('[ "$f" != /etc/init.d/mt5700d ] || mt5700d_init_updated=1'),
		'只合并 uci-defaults 不应触发服务重启：' + source);
}
const migration = post.indexOf('/usr/libexec/mt5700d/migrate-legacy.sh');
assert(migration >= 0 && migration < post.indexOf(apk[0]), '配置迁移必须早于补启动');
assert(post.includes('/etc/init.d/mt5700d enable'), '必须保留开机自启注册');
assert(post.includes('rm -f /tmp/luci-indexcache.*'), '必须清理 LuCI 索引缓存');
assert(post.includes('rm -rf /tmp/luci-modulecache/'), '必须清理 LuCI 模块缓存');
assert(post.includes('/etc/init.d/rpcd reload'), '必须重载 rpcd 以注册新接口及 ACL');
assert(/define Package\/luci-app-mt5700\/conffiles\n\/etc\/config\/mt5700d\nendef/.test(makefile),
	'安装优化不得丢失用户配置保护');

console.log('install lifecycle: lock isolation, APK/IPK startup ordering and upgrade safeguards passed');
