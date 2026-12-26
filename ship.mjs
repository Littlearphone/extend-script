#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = import.meta.dirname
const artifact = 'docs/nihility.umd.user.js'
const nginxTarget = 'D:\\UserProgram\\nginx\\html\\nihility.umd.user.js'

function run(command, args) {
  console.log(`$ ${command} ${args.join(' ')}`)
  execFileSync(command, args, { cwd: root, stdio: 'inherit' })
}

function capture(command, args) {
  return execFileSync(command, args, { cwd: root }).toString().trim()
}

run(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build'])

const version = /@version\s+(\S+)/.exec(fs.readFileSync(path.join(root, artifact), 'utf8'))?.[1] || ''

const dirtySource = capture('git', ['status', '--porcelain', '--', 'src'])
if (dirtySource) {
  console.log('\n⚠ src/ 里还有未提交的改动：这份产物包含它们，但源码还没进版本库（建议先把源码提交掉）')
}

if (fs.existsSync(path.dirname(nginxTarget))) {
  fs.copyFileSync(path.join(root, artifact), nginxTarget)
  console.log(`已同步到本机 nginx：${nginxTarget}`)
}

run('git', ['add', artifact])
const staged = capture('git', ['diff', '--cached', '--name-only'])
if (!staged) {
  console.log('\n产物没有变化，无需发布')
  process.exit(0)
}
run('git', ['commit', '-m', `重新构建用户脚本 ${version}`])
run('git', ['push'])
console.log(`\n已推送 ${version} —— 等 Tampermonkey 自己检查更新（或点它的「检查更新」）`)
