'use strict';

// 执行构建脚本实际使用的查找命令：同名服务脚本不能被当成 ELF 后端。
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

if (process.platform === 'win32') {
  console.log('SKIP: SDK 构建命令需要 POSIX find / sh（Linux CI 执行）');
  process.exit(0);
}

const source = fs.readFileSync(path.join(__dirname, '../scripts/sdk-build.sh'), 'utf8');
const entry = fs.readFileSync(path.join(__dirname, '../scripts/build-apk-aarch64-cortex-a53.sh'), 'utf8');
const configureJobs = entry.match(/^configure_build_jobs\(\) \{[\s\S]+?^\}/m);
assert(configureJobs, '一键入口必须配置编译并发');
function jobsResult(overrides = {}, detect = 'nproc() { echo 8; }') {
  const env = { ...process.env };
  delete env.BUILD_JOBS;
  delete env.CARGO_BUILD_JOBS;
  const script = `set -eu\nfail() { echo "$*" >&2; exit 1; }\n${detect}\n${configureJobs[0]}\nconfigure_build_jobs\nprintf '%s %s' "$BUILD_JOBS" "$CARGO_BUILD_JOBS"`;
  return spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { ...env, ...overrides } });
}
for (const [overrides, expected] of [
  [{}, '8 8'], [{ BUILD_JOBS: '2' }, '2 2'],
  [{ BUILD_JOBS: '8', CARGO_BUILD_JOBS: '4' }, '8 4'], [{ CARGO_BUILD_JOBS: '3' }, '8 3']
]) {
  const result = jobsResult(overrides);
  assert.strictEqual(result.status, 0, result.stderr);
  assert.strictEqual(result.stdout, expected);
}
assert.strictEqual(jobsResult({}, 'nproc() { return 1; }; getconf() { echo 6; }').stdout, '6 6');
assert.strictEqual(jobsResult({}, 'nproc() { return 1; }; getconf() { return 1; }').stdout, '1 1');
for (const name of ['BUILD_JOBS', 'CARGO_BUILD_JOBS']) {
  for (const value of ['0', '-1', '2.5', 'abc', '4 extra']) {
    assert.notStrictEqual(jobsResult({ [name]: value }).status, 0, `${name}=${value} 必须失败`);
  }
}
const compile = source.match(/^make -j"\$BUILD_JOBS" package\/luci-app-mt5700\/compile V=s$/m);
assert(compile, 'SDK 编译命令必须使用指定并发数');
const makeResult = spawnSync('sh', ['-c', `make() { printf '%s\\n' "$@"; }\n${compile[0]}`], {
  encoding: 'utf8', env: { ...process.env, BUILD_JOBS: '8' }
});
assert.strictEqual(makeResult.status, 0, makeResult.stderr);
assert.deepStrictEqual(makeResult.stdout.trim().split('\n'), ['-j8', 'package/luci-app-mt5700/compile', 'V=s']);
console.log('PASS: 并发自动检测、覆盖、非法参数与 make 参数传递');

const match = source.match(/^BIN_PATH=\$\((find build_dir[^\n]+)\)$/m);
assert(match, 'SDK 脚本必须明确查找后端安装文件');
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'mt5700-sdk-test-'));
const base = 'build_dir/target-test/luci-app-mt5700/.pkgdir/luci-app-mt5700';
function put(relative, content) {
  const file = path.join(fixture, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function findBackend() {
  const result = spawnSync('sh', ['-c', match[1]], { cwd: fixture, encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
  return result.stdout.trim();
}
try {
  put(base + '/etc/uci-defaults/mt5700d', '#!/bin/sh\n');
  put(base + '/etc/init.d/mt5700d', '#!/bin/sh /etc/rc.common\n');
  put(base + '/etc/config/mt5700d', "config mt5700d 'config'\n");
  assert.strictEqual(findBackend(), '', '只有同名脚本或配置时必须报告缺少后端');
  put(base + '/usr/bin/mt5700d', '\x7fELF');
  assert.strictEqual(findBackend(), base + '/usr/bin/mt5700d', '必须选择 usr/bin 中的后端');
  fs.unlinkSync(path.join(fixture, base, 'usr/bin/mt5700d'));
  assert.strictEqual(findBackend(), '', '后端缺失后不能回退到服务脚本');
  const cleanup = source.match(/^  (find "bin\/packages\/\$ARCH_PKGS"[^\n]+-delete)$/m);
  assert(cleanup, '构建前必须清理本项目的历史包');
  const stale = 'bin/packages/aarch64_cortex-a53/base/luci-i18n-mt5700-zh-cn-0.apk';
  const current = 'bin/packages/aarch64_cortex-a53/base/luci-app-mt5700-2.1.3-r1.apk';
  const library = 'bin/packages/aarch64_cortex-a53/base/libc-1.apk';
  const otherArch = 'bin/packages/x86_64/base/luci-app-mt5700-2.1.3-r1.apk';
  [stale, current, library, otherArch].forEach(file => put(file, 'fixture'));
  const result = spawnSync('sh', ['-c', cleanup[1]], {
    cwd: fixture, encoding: 'utf8', env: { ...process.env, ARCH_PKGS: 'aarch64_cortex-a53' }
  });
  assert.strictEqual(result.status, 0, result.stderr);
  assert(!fs.existsSync(path.join(fixture, stale)), '清理旧语言包');
  assert(!fs.existsSync(path.join(fixture, current)), '主包也必须重新生成');
  assert(fs.existsSync(path.join(fixture, library)), '保留其它系统包');
  assert(fs.existsSync(path.join(fixture, otherArch)), '保留其它架构的产物');
  console.log('PASS: SDK 后端定位与旧产物清理 7 项回归检查');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
