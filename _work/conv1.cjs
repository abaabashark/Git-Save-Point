const fs = require('fs')
const src = fs.readFileSync('test/client-entry.test.mjs', 'utf8')
let s = src
  .replace(`import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const clientPath = join(here, '..', 'client.js')`,
`const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const here = __dirname
const clientPath = join(here, '..', 'client.js')`)
s = s.replace(`test('客户端 API 路径与宿主注册路径一致（防漂移）', () => {`,
`test('客户端 API 路径与宿主注册路径一致（防漂移）', () => {`)
fs.writeFileSync('test/client-entry.test.cjs', s, 'utf8')
fs.unlinkSync('test/client-entry.test.mjs')
console.log('client-entry converted')
