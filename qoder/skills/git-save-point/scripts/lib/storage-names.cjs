'use strict'

const fs = require('node:fs')
const path = require('node:path')

const namespace = 'git-save-point'
const previousNamespace = 'git-guard'
const historyRefs = [`--exclude=refs/${namespace}/*`, `--exclude=refs/${previousNamespace}/*`, '--exclude=refs/stash', '--all']

// Read existing repository data until the first write creates the current file.
function metadataPath(dir, kind, forRead = false) {
  const current = path.join(dir, `${namespace}-${kind}.json`)
  if (forRead && !fs.existsSync(current)) return path.join(dir, `${previousNamespace}-${kind}.json`)
  return current
}

module.exports = { metadataPath, historyRefs }
